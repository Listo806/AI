BEGIN;
LOCK TABLE public.ai_agent_appointment_rules, public.ai_agent_automations IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE src text; dst text; cols text; selected text; updates text;
BEGIN
  FOR src, dst IN SELECT * FROM (VALUES
    ('ai_agent_appointment_rules','ai_instance_appointment_rules'),
    ('ai_agent_automations','ai_instance_automations')
  ) AS m(src,dst) LOOP
    -- Prepare the instance tables before backfill and trigger installation.
    EXECUTE format('CREATE TABLE public.%I (LIKE public.%I INCLUDING DEFAULTS INCLUDING CONSTRAINTS)', dst, src);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN workspace_instance_id uuid NOT NULL, ADD PRIMARY KEY (team_id, workspace_instance_id), ADD FOREIGN KEY (team_id, workspace_instance_id) REFERENCES public.workspace_entitlements(team_id,id) ON DELETE RESTRICT', dst);
    EXECUTE format('CREATE INDEX ON public.%I (workspace_instance_id)', dst);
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
