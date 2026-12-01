-- Read only; no activation or changes to production.
SELECT symbol, enabled, specification->>'approved' AS contract_approved,
 specification->>'sessionPolicy' AS session_policy,
 specification->>'calendarSource' AS calendar_source,
 specification->'calendar'->>'validFrom' AS calendar_from,
 specification->'calendar'->>'validUntil' AS calendar_until,
 specification->'openStates' AS open_states,
 ARRAY(SELECT k FROM unnest(ARRAY['instrumentType','marginModel','minVolume','maxVolume','volumeStep','sessionPolicy','specificationSource','feedVerificationReference','calendarSource','approvalReference','calendar','openStates']) AS t(k) WHERE NOT (specification ? k) OR specification->k = 'null'::jsonb) AS missing_fields
FROM charts_demo_instruments WHERE symbol IN ('USDJPY','GBPJPY','XAUUSD','XAGUSD') ORDER BY symbol;
