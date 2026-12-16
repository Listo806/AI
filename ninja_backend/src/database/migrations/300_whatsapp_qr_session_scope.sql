BEGIN;
ALTER TABLE whatsapp_qr_sessions ADD COLUMN IF NOT EXISTS team_id uuid;
ALTER TABLE whatsapp_qr_sessions ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE whatsapp_qr_sessions ADD CONSTRAINT qr_session_workspace_fk FOREIGN KEY (team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id);
ALTER TABLE whatsapp_qr_sessions ADD CONSTRAINT qr_session_scope_pair CHECK ((team_id IS NULL) = (workspace_instance_id IS NULL));
CREATE INDEX qr_session_workspace_idx ON whatsapp_qr_sessions(team_id,workspace_instance_id,user_id);
-- Existing sessions are deliberately not assigned using current selection: it is not historical evidence.
-- Keep UNIQUE(user_id) until Redis, socket and realtime routing are session-keyed.
COMMIT;
