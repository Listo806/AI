BEGIN;
ALTER TABLE dev_inbox_conversations ADD COLUMN IF NOT EXISTS is_quick boolean NOT NULL DEFAULT false;
ALTER TABLE dev_inbox_conversations DROP CONSTRAINT IF EXISTS dev_inbox_quick_thread_check;
ALTER TABLE dev_inbox_conversations ADD CONSTRAINT dev_inbox_quick_thread_check CHECK (NOT is_quick OR (visibility='direct' AND direct_recipient_id IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS dev_inbox_quick_thread_unique ON dev_inbox_conversations(admin_id,direct_recipient_id) WHERE is_quick;
UPDATE dev_inbox_preferences SET message_sounds=true WHERE message_sounds=false;
COMMIT;
