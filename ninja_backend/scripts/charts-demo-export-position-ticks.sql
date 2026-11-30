-- Read-only, bounded per-position export; run using the verifier role.
-- psql -X -qAt -v account_id=UUID -v position_id=UUID -f this-file > private-ticks.json
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
WITH p AS (
 SELECT p.* FROM charts_demo_positions p JOIN charts_demo_accounts a ON a.id=p.account_id AND a.generation=p.generation
 WHERE a.account_type='challenge' AND a.id=:'account_id'::uuid AND p.id=:'position_id'::uuid
), symbols AS (SELECT symbol FROM p UNION SELECT 'USDJPY' FROM p WHERE execution_spec->>'quoteCurrency'='JPY' UNION SELECT 'USD/JPY' FROM p WHERE execution_spec->>'quoteCurrency'='JPY'),
 ticks AS (SELECT q.* FROM charts_demo_quote_ticks q JOIN symbols s USING(symbol) CROSS JOIN p WHERE q.provider_at BETWEEN p.opened_at-interval '10 seconds' AND coalesce(p.closed_at,transaction_timestamp()) ORDER BY q.provider_at,q.symbol,q.bid,q.ask LIMIT 100001)
SELECT jsonb_build_object('revision',charts_demo_pass_revision(p.account_id),'position',to_jsonb(p),'executions',(SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.executed_at,e.id),'[]') FROM charts_demo_executions e WHERE e.account_id=p.account_id AND e.position_id=p.id),'truncated',(SELECT count(*)>100000 FROM ticks),'ticks',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY provider_at,symbol,bid,ask),'[]') FROM (SELECT * FROM ticks LIMIT 100000) t),'diagnostic_only',true) FROM p;
COMMIT;
