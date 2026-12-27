BEGIN;
-- Separate profiles belong to invitation-only Dev Inbox accounts. Never link
-- these accounts to CRM users automatically based on a matching email.
ALTER TABLE dev_inbox_accounts ADD COLUMN IF NOT EXISTS display_name text;
ALTER TABLE dev_inbox_accounts ADD COLUMN IF NOT EXISTS avatar_url text;

-- One lease per browser view; closing one tab does not disconnect other tabs.
-- Closed leases are retained briefly to reject an in-flight stale heartbeat.
CREATE TABLE IF NOT EXISTS dev_inbox_presence (
  actor_kind text NOT NULL CHECK (actor_kind IN ('admin','dev')),
  actor_id uuid NOT NULL,
  view_id uuid NOT NULL,
  dev_session_hash text REFERENCES dev_inbox_sessions(token_hash) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  closed boolean NOT NULL DEFAULT false,
  PRIMARY KEY (actor_kind,actor_id,view_id),
  CHECK ((actor_kind='dev') = (dev_session_hash IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS dev_inbox_presence_expiry ON dev_inbox_presence(expires_at);
COMMIT;
