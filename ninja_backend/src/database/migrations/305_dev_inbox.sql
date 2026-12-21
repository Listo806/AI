BEGIN;
CREATE TABLE IF NOT EXISTS dev_inbox_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL CHECK (email = lower(email)),
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'dev_inbox_only' CHECK (role = 'dev_inbox_only'),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dev_inbox_sessions (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES dev_inbox_accounts(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS dev_inbox_session_expiry ON dev_inbox_sessions(expires_at);
CREATE TABLE IF NOT EXISTS dev_inbox_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 150),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dev_inbox_members (
  conversation_id uuid NOT NULL REFERENCES dev_inbox_conversations(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES dev_inbox_accounts(id) ON DELETE CASCADE,
  PRIMARY KEY (conversation_id, account_id)
);
CREATE INDEX IF NOT EXISTS dev_inbox_member_accounts ON dev_inbox_members(account_id, conversation_id);
CREATE TABLE IF NOT EXISTS dev_inbox_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES dev_inbox_conversations(id) ON DELETE CASCADE,
  sender_admin_id uuid REFERENCES users(id),
  sender_dev_id uuid REFERENCES dev_inbox_accounts(id),
  sender_name text NOT NULL,
  body text NOT NULL DEFAULT '',
  pinned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((sender_admin_id IS NULL) <> (sender_dev_id IS NULL))
);
CREATE INDEX IF NOT EXISTS dev_inbox_message_thread ON dev_inbox_messages(conversation_id,id DESC);
CREATE TABLE IF NOT EXISTS dev_inbox_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id bigint NOT NULL REFERENCES dev_inbox_messages(id) ON DELETE CASCADE,
  name text NOT NULL,
  mime text NOT NULL,
  size integer NOT NULL CHECK (size BETWEEN 1 AND 8388608),
  content bytea NOT NULL CHECK (octet_length(content)=size)
);
CREATE INDEX IF NOT EXISTS dev_inbox_attachment_message ON dev_inbox_attachments(message_id);
CREATE TABLE IF NOT EXISTS dev_inbox_read_states (
  conversation_id uuid NOT NULL REFERENCES dev_inbox_conversations(id) ON DELETE CASCADE,
  actor_key text NOT NULL,
  last_message_id bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (conversation_id,actor_key)
);
CREATE TABLE IF NOT EXISTS dev_inbox_invitations (
  token_hash text PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES dev_inbox_conversations(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email=lower(email)),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dev_inbox_invitation_lookup ON dev_inbox_invitations(conversation_id,email);
CREATE TABLE IF NOT EXISTS dev_inbox_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 150),
  body text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dev_inbox_note_owner ON dev_inbox_notes(admin_id,updated_at DESC);
CREATE TABLE IF NOT EXISTS dev_inbox_attempts (
  bucket text PRIMARY KEY,
  hits integer NOT NULL,
  expires_at timestamptz NOT NULL
);
COMMIT;
