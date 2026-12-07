BEGIN;
CREATE TABLE IF NOT EXISTS projects (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
CREATE TABLE IF NOT EXISTS team_tasks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
        title VARCHAR(255) NOT NULL,
        description TEXT,
        status VARCHAR(32) NOT NULL DEFAULT 'pending',
        priority VARCHAR(20) NOT NULL DEFAULT 'medium',
        task_type VARCHAR(50) NOT NULL DEFAULT 'task',
        assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
        created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        due_date TIMESTAMPTZ,
        progress INT NOT NULL DEFAULT 0,
        estimated_minutes INT NOT NULL DEFAULT 0,
        labels TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT team_tasks_status_check
          CHECK (status IN ('pending','in_progress','review','on_hold','completed','cancelled')),
        CONSTRAINT team_tasks_priority_check
          CHECK (priority IN ('low','medium','high','urgent')),
        CONSTRAINT team_tasks_progress_check
          CHECK (progress >= 0 AND progress <= 100)
      );
ALTER TABLE team_tasks ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE team_tasks ADD CONSTRAINT team_tasks_business_scope_fk FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS team_tasks_business_scope_idx ON team_tasks(team_id,workspace_instance_id);
UPDATE team_tasks r SET workspace_instance_id=e.id FROM workspace_entitlements e
WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND ('business-suite'=ANY(r.labels) OR r.task_type='business')
AND e.workspace_id='business' AND e.status='active'
AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.workspace_id='business' AND x.id<>e.id);
ALTER TABLE stored_files ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE stored_files ADD CONSTRAINT stored_files_business_scope_fk FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS stored_files_business_scope_idx ON stored_files(team_id,workspace_instance_id);
UPDATE stored_files r SET workspace_instance_id=e.id FROM workspace_entitlements e
WHERE r.team_id=e.team_id AND r.workspace_instance_id IS NULL AND (r.folder='business-suite' OR r.folder LIKE 'business-suite/%')
AND e.workspace_id='business' AND e.status='active'
AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.workspace_id='business' AND x.id<>e.id);
COMMIT;
