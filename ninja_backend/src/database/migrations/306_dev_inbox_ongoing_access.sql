BEGIN;
CREATE TABLE IF NOT EXISTS dev_inbox_ongoing_members (
  admin_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES dev_inbox_accounts(id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (admin_id,account_id)
);
CREATE INDEX IF NOT EXISTS dev_inbox_ongoing_account_idx ON dev_inbox_ongoing_members(account_id,admin_id);
ALTER TABLE dev_inbox_members ADD COLUMN IF NOT EXISTS granted_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE dev_inbox_invitations ADD COLUMN IF NOT EXISTS access_scope text NOT NULL DEFAULT 'conversation';
ALTER TABLE dev_inbox_invitations ADD COLUMN IF NOT EXISTS admin_id uuid REFERENCES users(id) ON DELETE CASCADE;
UPDATE dev_inbox_invitations i SET admin_id=c.admin_id FROM dev_inbox_conversations c WHERE i.conversation_id=c.id AND i.admin_id IS NULL;
ALTER TABLE dev_inbox_invitations ALTER COLUMN conversation_id DROP NOT NULL;
ALTER TABLE dev_inbox_invitations DROP CONSTRAINT IF EXISTS dev_inbox_invite_scope_check;
ALTER TABLE dev_inbox_invitations ADD CONSTRAINT dev_inbox_invite_scope_check CHECK (
 (access_scope='conversation' AND conversation_id IS NOT NULL) OR
 (access_scope='all' AND conversation_id IS NULL AND admin_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS dev_inbox_invite_owner_email_idx ON dev_inbox_invitations(admin_id,email,access_scope);
CREATE TABLE IF NOT EXISTS dev_inbox_preferences (
 actor_key text PRIMARY KEY,
 message_sounds boolean NOT NULL DEFAULT true
);
-- Only changes after this migration are logged. No historical replay.
CREATE TABLE IF NOT EXISTS dev_inbox_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 conversation_id uuid NOT NULL REFERENCES dev_inbox_conversations(id) ON DELETE CASCADE,
 message_id bigint NOT NULL,
 event_type text NOT NULL CHECK (event_type IN ('message','delete','pin')),
 actor_key text NOT NULL,
 pinned boolean,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS dev_inbox_events_thread_idx ON dev_inbox_events(conversation_id,id);
COMMIT;
