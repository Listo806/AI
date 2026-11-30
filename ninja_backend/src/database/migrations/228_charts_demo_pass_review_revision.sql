BEGIN;
-- Shared canonical revision for the worker and independent reviewer. Existing v10 evidence
-- intentionally does not match this version. Caller must hold the account lock when consuming.
CREATE OR REPLACE FUNCTION charts_demo_pass_revision(p_account uuid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public SET TimeZone = 'UTC' SET DateStyle = 'ISO, YMD' AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('v19',
   jsonb_build_array(a.id,a.generation,a.rules,a.balance,a.starting_balance,a.challenge_threshold,a.leverage),
   (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM public.charts_demo_positions t WHERE t.account_id=a.id),
   (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM public.charts_demo_orders t WHERE t.account_id=a.id),
   (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM public.charts_demo_executions t WHERE t.account_id=a.id),
   (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM public.charts_demo_ledger t WHERE t.account_id=a.id),
   (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM public.charts_demo_challenge_days t WHERE t.account_id=a.id),
   (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id),'[]'::jsonb) FROM public.charts_demo_equity_observations t WHERE t.account_id=a.id AND t.generation=a.generation),
   (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM public.charts_demo_cutoff_reviews t WHERE t.account_id=a.id AND t.generation=a.generation),
   (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM public.charts_demo_cutoff_decisions t WHERE t.account_id=a.id AND t.generation=a.generation),
   (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM public.charts_demo_cutoff_resolutions t WHERE t.account_id=a.id AND t.generation=a.generation)
 )::text,'UTF8')),'hex') FROM public.charts_demo_accounts a WHERE a.id=p_account;
$$;
REVOKE ALL ON FUNCTION charts_demo_pass_revision(uuid) FROM PUBLIC;
COMMIT;
