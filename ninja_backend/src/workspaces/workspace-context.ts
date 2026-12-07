import { ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

/** Resolve only server-side selections; never fall back from an invalid selection. */
export async function resolveWorkspaceContext(db: DatabaseService, teamId: string, userId: string, legacyOnly = true): Promise<string> {
  if (!teamId || !userId) throw new ForbiddenException('Account membership required');
  const { rows } = await db.query(`SELECT e.id, e.status, (NOT EXISTS (SELECT 1 FROM workspace_recurring_contracts rc WHERE rc.team_id=e.team_id AND rc.workspace_instance_id=e.id AND (rc.status NOT IN ('active','past_due') OR rc.next_billing_at IS NULL OR rc.next_billing_at<=now()))) AS billing_allowed, s.workspace_instance_id AS selected,
    (t.owner_id=$2 OR (EXISTS (SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=$2 AND lower(m.status::text)='active')
      AND EXISTS (SELECT 1 FROM workspace_instance_members w WHERE w.team_id=t.id AND w.workspace_instance_id=e.id AND w.user_id=$2))) AS allowed
    FROM workspace_entitlements e JOIN teams t ON t.id=e.team_id
    LEFT JOIN workspace_instance_selection s ON s.team_id=t.id AND s.user_id=$2
    WHERE e.team_id=$1`, [teamId, userId]);
  const selected = rows[0]?.selected;
  const eligible = rows.filter(r => r.status === 'active' && r.allowed === true && r.billing_allowed === true);
  if (legacyOnly && rows.length !== 1) throw new ForbiddenException('CRM workspace isolation pending');
  const resolved = selected ? eligible.find(r => r.id === selected) : eligible.length === 1 ? eligible[0] : undefined;
  if (!resolved) throw new ForbiddenException('Select an authorized active workspace');
  return resolved.id;
}

/** Validate assignment against the exact account and instance, not just team membership. */
export async function assertWorkspaceAssignee(db: DatabaseService, teamId: string | null, workspaceId: string | null, assigneeId: string, actorId: string): Promise<void> {
  if (!teamId) {
    if (assigneeId !== actorId) throw new ForbiddenException('Personal records can only be assigned to their owner');
    return;
  }
  if (!workspaceId) throw new ForbiddenException('Workspace required');
  const { rows } = await db.query(`SELECT 1 FROM users u JOIN teams t ON t.id=$1
    JOIN workspace_entitlements e ON e.team_id=t.id AND e.id=$2 AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_recurring_contracts rc WHERE rc.team_id=e.team_id AND rc.workspace_instance_id=e.id AND (rc.status NOT IN ('active','past_due') OR rc.next_billing_at IS NULL OR rc.next_billing_at<=now()))
    WHERE u.id=$3 AND u.is_active=true AND (t.owner_id=u.id OR (
      EXISTS (SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=u.id AND lower(m.status::text)='active')
      AND EXISTS (SELECT 1 FROM workspace_instance_members w WHERE w.team_id=t.id AND w.workspace_instance_id=e.id AND w.user_id=u.id)))`, [teamId, workspaceId, assigneeId]);
  if (!rows.length) throw new ForbiddenException('Assignee is not an active workspace member');
}
