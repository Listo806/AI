BEGIN;
ALTER TABLE dev_inbox_invitations ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid();
UPDATE dev_inbox_invitations SET id=gen_random_uuid() WHERE id IS NULL;
ALTER TABLE dev_inbox_invitations ALTER COLUMN id SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS dev_inbox_invitation_public_id ON dev_inbox_invitations(id);
CREATE TABLE IF NOT EXISTS dev_inbox_note_images (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 note_id uuid NOT NULL REFERENCES dev_inbox_notes(id) ON DELETE CASCADE,
 position integer NOT NULL CHECK(position BETWEEN 0 AND 100000),
 sort_order integer NOT NULL CHECK(sort_order BETWEEN 0 AND 4),
 mime text NOT NULL CHECK(mime IN ('image/png','image/jpeg','image/gif','image/webp')),
 size integer NOT NULL CHECK(size BETWEEN 1 AND 8388608),
 content bytea NOT NULL CHECK(octet_length(content)=size)
);
CREATE INDEX IF NOT EXISTS dev_inbox_note_images_note_idx ON dev_inbox_note_images(note_id,sort_order);
COMMIT;
