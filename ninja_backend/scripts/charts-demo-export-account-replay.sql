-- psql -X -qAt -v account_id=UUID -f scripts/charts-demo-export-account-replay.sql > private-audit.json
-- Read-only consistent snapshot. Never use sample coverage as a passing certificate.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
WITH a AS (SELECT * FROM charts_demo_accounts WHERE id=:'account_id'::uuid AND account_type='challenge'),
p AS (SELECT p.* FROM charts_demo_positions p JOIN a ON p.account_id=a.id AND p.generation=a.generation),
symbols AS (SELECT DISTINCT symbol FROM p UNION SELECT 'USD/JPY' WHERE EXISTS(SELECT 1 FROM p) UNION SELECT 'USDJPY' WHERE EXISTS(SELECT 1 FROM p)),
obs AS (SELECT o.*,lag(observed_at) OVER(ORDER BY observed_at,id) AS previous_at FROM charts_demo_equity_observations o JOIN a ON o.account_id=a.id AND o.generation=a.generation),
polls AS (SELECT e.*,lag(observed_at) OVER(PARTITION BY symbol ORDER BY observed_at,id) AS previous_at FROM charts_demo_quote_poll_events e JOIN symbols USING(symbol) WHERE e.observed_at >= (SELECT created_at FROM a)),
window_bounds AS (SELECT min(opened_at) AS first_at,max(coalesce(closed_at,transaction_timestamp())) AS last_at FROM p)
 , ticks AS (SELECT q.* FROM charts_demo_quote_ticks q JOIN symbols USING(symbol) CROSS JOIN window_bounds w WHERE q.provider_at BETWEEN w.first_at-interval '10 seconds' AND w.last_at ORDER BY q.provider_at,q.symbol,q.bid,q.ask LIMIT 100001)
SELECT jsonb_build_object('snapshot_at',transaction_timestamp(),'truncated',(SELECT count(*)>100000 FROM ticks),'ticks',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY provider_at,symbol,bid,ask),'[]') FROM (SELECT * FROM ticks LIMIT 100000) t),'revision',charts_demo_pass_revision(a.id),'account',to_jsonb(a)-'user_id',
 'threshold_events',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id),'[]') FROM charts_demo_threshold_events t WHERE t.account_id=a.id AND t.generation=a.generation),
 'positions',(SELECT coalesce(jsonb_agg(to_jsonb(p)),'[]') FROM p),
 'orders',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM charts_demo_orders t WHERE t.account_id=a.id),
 'executions',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM charts_demo_executions t WHERE t.account_id=a.id),
 'ledger',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM charts_demo_ledger t WHERE t.account_id=a.id),
 'days',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM charts_demo_challenge_days t WHERE t.account_id=a.id),
 'reviews',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM charts_demo_cutoff_reviews t WHERE t.account_id=a.id),
 'decisions',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM charts_demo_cutoff_decisions t WHERE t.account_id=a.id),
 'resolutions',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM charts_demo_cutoff_resolutions t WHERE t.account_id=a.id),
 'equity',(SELECT coalesce(jsonb_agg(to_jsonb(obs) ORDER BY observed_at,id),'[]') FROM obs),
 'poll_anomalies',(SELECT coalesce(jsonb_agg(to_jsonb(polls)),'[]') FROM polls WHERE outcome<>'received' OR provider_at IS NULL OR provider_at>observed_at OR observed_at-provider_at>interval '10 seconds' OR observed_at-previous_at>interval '10 seconds'),
 'tick_summary',(SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') FROM (SELECT s.symbol,count(q.symbol) AS ticks,min(q.provider_at) AS oldest,max(q.provider_at) AS newest FROM symbols s CROSS JOIN window_bounds w LEFT JOIN charts_demo_quote_ticks q ON q.symbol=s.symbol AND q.provider_at BETWEEN w.first_at-interval '10 seconds' AND w.last_at GROUP BY s.symbol) t),
 'continuous_coverage_verified',false,'diagnostic_only',true) FROM a;
COMMIT;
