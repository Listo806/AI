BEGIN;
-- Additive preparation only. Legacy tables remain authoritative until all
-- runtime readers/writers are migrated. Do not enable multi-workspace purchases.
DO $$
DECLARE
  source_table text;
  target_table text;
  columns_sql text;
  select_sql text;
BEGIN
  FOR source_table, target_table IN
    SELECT * FROM (VALUES
      ('ai_agent_settings', 'ai_instance_agent_settings'),
      ('ai_agent_business_profiles', 'ai_instance_business_profiles'),
      ('ai_agent_behavior', 'ai_instance_agent_behavior')
    ) AS mapping(source_name, target_name)
  LOOP
    -- Copy column types, defaults, NOT NULL and CHECK constraints, but not
    -- the legacy team-only primary key or indexes.
    EXECUTE format('CREATE TABLE public.%I (LIKE public.%I INCLUDING DEFAULTS INCLUDING CONSTRAINTS)', target_table, source_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN workspace_instance_id uuid NOT NULL, ADD PRIMARY KEY (team_id, workspace_instance_id), ADD FOREIGN KEY (team_id, workspace_instance_id) REFERENCES public.workspace_entitlements(team_id,id) ON DELETE RESTRICT', target_table);
    EXECUTE format('CREATE INDEX ON public.%I (workspace_instance_id)', target_table);
    SELECT string_agg(format('%I', attname), ', ' ORDER BY attnum),
           string_agg(format('s.%I', attname), ', ' ORDER BY attnum)
      INTO columns_sql, select_sql
      FROM pg_attribute
      WHERE attrelid = format('public.%I', source_table)::regclass
        AND attnum > 0 AND NOT attisdropped;
    -- Only a single entitlement across all statuses is unambiguous.
    -- Leave accounts with zero/multiple/inactive entitlements untouched.
    EXECUTE format($query$
      INSERT INTO public.%I (%s, workspace_instance_id)
      SELECT %s, e.instance_id
      FROM public.%I s
      JOIN (
        SELECT team_id, (array_agg(id))[1] AS instance_id
        FROM public.workspace_entitlements
        GROUP BY team_id
        HAVING count(*) = 1 AND bool_and(status = 'active')
      ) e ON e.team_id = s.team_id
      ON CONFLICT (team_id, workspace_instance_id) DO NOTHING
    $query$, target_table, columns_sql, select_sql, source_table);
    EXECUTE format('COMMENT ON TABLE public.%I IS %L', target_table,
      'Preparation snapshot only; legacy configuration remains authoritative. Reconcile before switching runtime readers and writers.');
  END LOOP;
END $$;
COMMIT;
