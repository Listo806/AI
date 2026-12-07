BEGIN;
CREATE TABLE IF NOT EXISTS workspace_conversation_assist_turns (
 turn_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 team_id uuid NOT NULL,
 workspace_instance_id uuid NOT NULL,
 user_id uuid NOT NULL,
 session_id text NOT NULL,
 revision bigint NOT NULL,
 request_hash text NOT NULL,
 status text NOT NULL DEFAULT 'processing' CHECK(status IN ('processing','completed','review_required')),
 response jsonb,
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(team_id,workspace_instance_id,user_id,session_id,revision),
 FOREIGN KEY(team_id,workspace_instance_id,user_id,session_id) REFERENCES workspace_conversation_assist_sessions(team_id,workspace_instance_id,user_id,session_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS workspace_assist_turn_lookup ON workspace_conversation_assist_turns(team_id,workspace_instance_id,user_id,session_id,request_hash,updated_at DESC);
COMMIT;
