ALTER TABLE crm_imports_integrations ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE crm_imports_integrations ADD CONSTRAINT crm_import_workspace_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id);
CREATE INDEX IF NOT EXISTS crm_import_workspace_idx ON crm_imports_integrations(team_id,workspace_instance_id);
