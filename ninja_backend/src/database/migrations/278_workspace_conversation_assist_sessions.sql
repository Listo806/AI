BEGIN;
CREATE TABLE IF NOT EXISTS workspace_conversation_assist_sessions (
 team_id uuid NOT NULL,
 workspace_instance_id uuid NOT NULL,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 session_id text NOT NULL,
 state jsonb NOT NULL DEFAULT '{"stage":"welcome","slots":{}}'::jsonb,
 history jsonb NOT NULL DEFAULT '[]'::jsonb,
 revision bigint NOT NULL DEFAULT 0,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(team_id,workspace_instance_id,user_id,session_id),
 FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE CASCADE,
 CHECK(jsonb_typeof(state)='object'),
 CHECK(jsonb_typeof(history)='array')
);
COMMIT;
