BEGIN;
-- Existing rooms stay shared. Do not infer private recipients from old grants.
ALTER TABLE dev_inbox_conversations ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'shared';
ALTER TABLE dev_inbox_conversations ADD COLUMN IF NOT EXISTS direct_recipient_id uuid REFERENCES dev_inbox_accounts(id) ON DELETE RESTRICT;
ALTER TABLE dev_inbox_conversations DROP CONSTRAINT IF EXISTS dev_inbox_conversation_visibility_check;
ALTER TABLE dev_inbox_conversations ADD CONSTRAINT dev_inbox_conversation_visibility_check CHECK (
 visibility IN ('shared','direct') AND (visibility='direct' OR direct_recipient_id IS NULL)
);
-- Any future insert without an explicit visibility is private/unassigned.
ALTER TABLE dev_inbox_conversations ALTER COLUMN visibility SET DEFAULT 'direct';
CREATE INDEX IF NOT EXISTS dev_inbox_direct_recipient_idx ON dev_inbox_conversations(direct_recipient_id) WHERE visibility='direct';
-- Enforce the single-member invariant even if a future API writer forgets it.
CREATE OR REPLACE FUNCTION dev_inbox_check_direct_member() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM dev_inbox_conversations c WHERE c.id=NEW.conversation_id
   AND c.visibility='direct' AND c.direct_recipient_id IS DISTINCT FROM NEW.account_id) THEN
   RAISE EXCEPTION 'Direct conversation member must be its recipient' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS dev_inbox_direct_member_check ON dev_inbox_members;
CREATE TRIGGER dev_inbox_direct_member_check BEFORE INSERT OR UPDATE ON dev_inbox_members
FOR EACH ROW EXECUTE FUNCTION dev_inbox_check_direct_member();
-- Recipient identity is immutable after assignment. Revoking access deletes the
-- grant, not the identity, so existing history cannot be re-addressed.
CREATE OR REPLACE FUNCTION dev_inbox_check_direct_recipient() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.visibility='direct' AND (NEW.visibility<>'direct' OR
   (OLD.direct_recipient_id IS NOT NULL AND NEW.direct_recipient_id IS DISTINCT FROM OLD.direct_recipient_id)) THEN
   RAISE EXCEPTION 'Direct conversation recipient cannot be changed' USING ERRCODE='23514';
 END IF;
 IF NEW.visibility='direct' AND EXISTS(SELECT 1 FROM dev_inbox_members dm WHERE dm.conversation_id=NEW.id
   AND dm.account_id IS DISTINCT FROM NEW.direct_recipient_id) THEN
   RAISE EXCEPTION 'Direct conversation cannot contain another member' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS dev_inbox_direct_recipient_check ON dev_inbox_conversations;
CREATE TRIGGER dev_inbox_direct_recipient_check BEFORE UPDATE OF visibility,direct_recipient_id ON dev_inbox_conversations
FOR EACH ROW EXECUTE FUNCTION dev_inbox_check_direct_recipient();
COMMIT;
