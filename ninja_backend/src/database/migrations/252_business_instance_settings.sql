BEGIN;
CREATE TABLE IF NOT EXISTS business_instance_settings (
 team_id uuid NOT NULL,
 workspace_instance_id uuid NOT NULL,
 currency varchar(8) NOT NULL DEFAULT 'USD',
 invoice_prefix varchar(20) NOT NULL DEFAULT 'INV',
 estimate_prefix varchar(20) NOT NULL DEFAULT 'EST',
 payment_terms_days int NOT NULL DEFAULT 30,
 tax_rate numeric(7,4) NOT NULL DEFAULT 0,
 updated_by uuid,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(team_id,workspace_instance_id),
 FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE RESTRICT
);
INSERT INTO business_instance_settings(team_id,workspace_instance_id,currency,invoice_prefix,estimate_prefix,payment_terms_days,tax_rate,updated_by,updated_at)
SELECT s.team_id,e.id,s.currency,s.invoice_prefix,s.estimate_prefix,s.payment_terms_days,s.tax_rate,s.updated_by,s.updated_at
FROM business_settings s JOIN workspace_entitlements e ON e.team_id=s.team_id AND e.workspace_id='business' AND e.status='active'
WHERE s.workspace_instance_id=e.id OR (s.workspace_instance_id IS NULL AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id))
ON CONFLICT DO NOTHING;
COMMIT;
