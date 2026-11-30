BEGIN;
CREATE TABLE charts_demo_threshold_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES charts_demo_accounts(id),
 generation integer NOT NULL,
 effective_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 threshold numeric(24,8) NOT NULL CHECK(threshold <> 'NaN'::numeric),
 previous_threshold numeric(24,8),
 origin text NOT NULL CHECK(origin IN ('creation','migration_baseline','increase')),
 CHECK ((origin='increase' AND previous_threshold IS NOT NULL AND threshold>previous_threshold) OR (origin<>'increase' AND previous_threshold IS NULL))
);
CREATE INDEX ON charts_demo_threshold_events(account_id,generation,id);
-- Prevent concurrent account changes during baseline installation.
LOCK TABLE charts_demo_accounts IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO charts_demo_threshold_events(account_id,generation,threshold,origin)
 SELECT id,generation,challenge_threshold,'migration_baseline' FROM charts_demo_accounts WHERE account_type='challenge' AND challenge_threshold IS NOT NULL;
CREATE FUNCTION charts_demo_capture_threshold() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.account_type <> 'challenge' THEN RETURN NEW; END IF;
 IF NEW.challenge_threshold IS NULL OR NEW.challenge_threshold='NaN'::numeric THEN RAISE EXCEPTION 'Invalid challenge threshold'; END IF;
 IF TG_OP='INSERT' THEN
  INSERT INTO public.charts_demo_threshold_events(account_id,generation,threshold,origin) VALUES(NEW.id,NEW.generation,NEW.challenge_threshold,'creation');
 ELSE
  IF NEW.generation IS DISTINCT FROM OLD.generation OR NEW.challenge_threshold<OLD.challenge_threshold OR OLD.challenge_threshold IS NULL THEN RAISE EXCEPTION 'Invalid challenge threshold transition'; END IF;
  IF NEW.challenge_threshold IS DISTINCT FROM OLD.challenge_threshold THEN
   INSERT INTO public.charts_demo_threshold_events(account_id,generation,threshold,previous_threshold,origin) VALUES(NEW.id,NEW.generation,NEW.challenge_threshold,OLD.challenge_threshold,'increase');
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER charts_demo_capture_threshold AFTER INSERT OR UPDATE OF challenge_threshold,generation ON charts_demo_accounts FOR EACH ROW EXECUTE FUNCTION charts_demo_capture_threshold();
REVOKE ALL ON FUNCTION charts_demo_capture_threshold() FROM PUBLIC;
REVOKE ALL ON charts_demo_threshold_events FROM PUBLIC;

-- Shared canonical revision for the worker and independent reviewer. Existing v10 evidence
-- intentionally does not match this version. Caller must hold the account lock when consuming.
CREATE OR REPLACE FUNCTION charts_demo_pass_revision(p_account uuid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public SET TimeZone = 'UTC' SET DateStyle = 'ISO, YMD' AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('v26',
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
, (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id),'[]'::jsonb) FROM public.charts_demo_threshold_events t WHERE t.account_id=a.id AND t.generation=a.generation)
 )::text,'UTF8')),'hex') FROM public.charts_demo_accounts a WHERE a.id=p_account;
$$;
REVOKE ALL ON FUNCTION charts_demo_pass_revision(uuid) FROM PUBLIC;
COMMIT;
