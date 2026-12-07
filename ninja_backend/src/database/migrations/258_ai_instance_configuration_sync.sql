BEGIN;
-- Legacy writers remain authoritative while the purchase gate is closed.
LOCK TABLE public.ai_agent_settings, public.ai_agent_business_profiles, public.ai_agent_behavior IN SHARE ROW EXCLUSIVE MODE;
CREATE OR REPLACE FUNCTION public.sync_ai_instance_configuration() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  account_id uuid;
  instance_id uuid;
  target_table text := TG_ARGV[0];
  cols text;
  updates text;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.team_id IS DISTINCT FROM NEW.team_id THEN
    RAISE EXCEPTION 'AI configuration account cannot be reassigned';
  END IF;
  IF TG_OP = 'DELETE' THEN account_id := OLD.team_id; ELSE account_id := NEW.team_id; END IF;
  SELECT (array_agg(id))[1] INTO instance_id FROM public.workspace_entitlements
    WHERE team_id = account_id HAVING count(*) = 1 AND bool_and(status = 'active');
  IF instance_id IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'DELETE' THEN
    EXECUTE format('DELETE FROM public.%I WHERE team_id = $1 AND workspace_instance_id = $2', target_table) USING account_id, instance_id;
    RETURN NULL;
  END IF;
  SELECT string_agg(format('%I', attname), ', ' ORDER BY attnum),
         string_agg(format('%1$I = EXCLUDED.%1$I', attname), ', ' ORDER BY attnum) FILTER (WHERE attname <> 'team_id')
    INTO cols, updates FROM pg_attribute WHERE attrelid = TG_RELID AND attnum > 0 AND NOT attisdropped;
  EXECUTE format('INSERT INTO public.%I (%s, workspace_instance_id) SELECT %s, $2 FROM jsonb_populate_record(NULL::public.%I, $1) ON CONFLICT (team_id, workspace_instance_id) DO UPDATE SET %s', target_table, cols, cols, TG_TABLE_NAME, updates)
    USING to_jsonb(NEW), instance_id;
  RETURN NULL;
END $$;
DO $$
DECLARE src text; dst text; cols text; selected text; updates text;
BEGIN
  FOR src, dst IN SELECT * FROM (VALUES
    ('ai_agent_settings','ai_instance_agent_settings'),
    ('ai_agent_business_profiles','ai_instance_business_profiles'),
    ('ai_agent_behavior','ai_instance_agent_behavior')
  ) AS m(src,dst) LOOP
    SELECT string_agg(format('%I',attname), ', ' ORDER BY attnum),
           string_agg(format('s.%I',attname), ', ' ORDER BY attnum),
           string_agg(format('%1$I = EXCLUDED.%1$I',attname), ', ' ORDER BY attnum) FILTER (WHERE attname <> 'team_id')
      INTO cols, selected, updates FROM pg_attribute WHERE attrelid = format('public.%I',src)::regclass AND attnum > 0 AND NOT attisdropped;
    EXECUTE format('INSERT INTO public.%I (%s,workspace_instance_id) SELECT %s,e.instance_id FROM public.%I s JOIN (SELECT team_id,(array_agg(id))[1] AS instance_id FROM public.workspace_entitlements GROUP BY team_id HAVING count(*)=1 AND bool_and(status=''active'')) e ON e.team_id=s.team_id ON CONFLICT (team_id,workspace_instance_id) DO UPDATE SET %s',dst,cols,selected,src,updates);
    EXECUTE format('DROP TRIGGER IF EXISTS sync_ai_instance_configuration ON public.%I',src);
    EXECUTE format('CREATE TRIGGER sync_ai_instance_configuration AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.sync_ai_instance_configuration(%L)',src,dst);
    -- Read only the exact singleton instance. Fall back to the authoritative
    -- legacy row if no snapshot exists (e.g. entitlement created later).
    -- Never expose account-wide configuration through these views for multi-instance accounts.
    EXECUTE format('CREATE OR REPLACE VIEW public.%I AS SELECT %s FROM public.%I s JOIN (SELECT team_id,(array_agg(id))[1] AS instance_id FROM public.workspace_entitlements GROUP BY team_id HAVING count(*)=1 AND bool_and(status=''active'')) e ON e.team_id=s.team_id AND e.instance_id=s.workspace_instance_id JOIN public.%I legacy ON legacy.team_id=s.team_id UNION ALL SELECT %s FROM public.%I s WHERE NOT EXISTS (SELECT 1 FROM public.workspace_entitlements w WHERE w.team_id=s.team_id) OR (EXISTS (SELECT 1 FROM public.workspace_entitlements w WHERE w.team_id=s.team_id GROUP BY w.team_id HAVING count(*)=1 AND bool_and(status=''active'')) AND NOT EXISTS (SELECT 1 FROM public.%I i JOIN public.workspace_entitlements w ON w.team_id=i.team_id AND w.id=i.workspace_instance_id WHERE i.team_id=s.team_id AND w.status=''active''))',dst||'_read',selected,dst,src,selected,src,dst);
  END LOOP;
END $$;
COMMIT;
