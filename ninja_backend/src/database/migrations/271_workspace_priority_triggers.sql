BEGIN;
CREATE TABLE IF NOT EXISTS workspace_zone_scarcity_state (
 team_id uuid NOT NULL, workspace_instance_id uuid NOT NULL,
 zone_id uuid NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
 is_scarcity boolean NOT NULL, transition_at timestamptz,
 PRIMARY KEY(team_id,workspace_instance_id,zone_id),
 FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS workspace_priority_trigger_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 team_id uuid NOT NULL, workspace_instance_id uuid NOT NULL,
 agent_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 buyer_id uuid NOT NULL REFERENCES buyers(id) ON DELETE CASCADE,
 trigger_type text NOT NULL CHECK(trigger_type IN ('intent_spike','new_matching_listing','market_scarcity')),
 triggered_at timestamptz NOT NULL DEFAULT now(), cooldown_until timestamptz NOT NULL,
 FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS workspace_priority_trigger_lookup ON workspace_priority_trigger_history(team_id,workspace_instance_id,agent_id,buyer_id,trigger_type,triggered_at DESC);
COMMIT;
