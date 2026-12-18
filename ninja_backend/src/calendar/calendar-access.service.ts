import { Injectable, ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { resolveWorkspaceContext } from '../workspaces/workspace-context';
import { getWorkspace } from '../workspaces/workspace-registry';

export type CalendarScope =
  | { mode: 'workspace'; teamId: string; workspaceInstanceId: string; workspaceType: string }
  | { mode: 'personal'; ownerId: string }
  | { mode: 'select_workspace'; choices: Array<{ workspaceInstanceId: string; name: string }>; code: string; message: string }
  | { mode: 'unavailable'; code: string; message: string };

@Injectable()
export class CalendarAccessService {
  constructor(private readonly db: DatabaseService) {}

  async context(user: any): Promise<CalendarScope> {
    const userId = user?.id;
    const teamId = user?.teamId || user?.team_id;
    if (!userId) throw new ForbiddenException('Account identity required');

    if (teamId) {
      try {
        // Keep the existing customer boundary, including membership, billing,
        // currently selected instance and refusal to guess an invalid selection.
        const workspaceInstanceId = await resolveWorkspaceContext(this.db, teamId, userId, false);
        const row = await this.db.query(
          'SELECT workspace_id FROM workspace_entitlements WHERE team_id=$1 AND id=$2',
          [teamId, workspaceInstanceId],
        );
        if (!row.rows.length) throw new ForbiddenException('Workspace selection changed');
        return { mode: 'workspace', teamId, workspaceInstanceId, workspaceType: row.rows[0].workspace_id };
      } catch (error) {
        // Database/other server failures must not become a permission bypass.
        if (!(error instanceof ForbiddenException)) throw error;
      }
      // Same authorization predicates as workspace instance selection. Only
      // list choices the authenticated user can select, never another team.
      const allowed = await this.db.query(`SELECT e.id,e.workspace_id FROM workspace_entitlements e
        JOIN teams t ON t.id=e.team_id WHERE e.team_id=$1 AND e.status='active'
        AND (t.owner_id=$2 OR (EXISTS(SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=$2 AND lower(m.status::text)='active')
          AND EXISTS(SELECT 1 FROM workspace_instance_members w WHERE w.team_id=t.id AND w.workspace_instance_id=e.id AND w.user_id=$2)))
        AND NOT EXISTS(SELECT 1 FROM workspace_recurring_contracts rc WHERE rc.team_id=e.team_id AND rc.workspace_instance_id=e.id
          AND (rc.status NOT IN ('active','past_due') OR rc.next_billing_at IS NULL OR rc.next_billing_at<=now()))
        ORDER BY e.created_at,e.id`, [teamId,userId]);
      if (allowed.rows.length) return {
        mode:'select_workspace', code:'CALENDAR_WORKSPACE_SELECTION_REQUIRED',
        message:'Select an authorized workspace to open its calendar.',
        choices:allowed.rows.map(r=>({workspaceInstanceId:r.id,name:getWorkspace(r.workspace_id)?.name || r.workspace_id})),
      };
    }

    // Internal admins may have platform access but no customer subscription
    // or workspace whatsoever. Give them a distinct private schedule, NOT
    // global customer appointments or a fabricated workspace entitlement.
    // Check active internal access directly in DB; never trust a legacy role
    // string, browser-supplied user/role, or UI flag.
    const admin = await this.db.query(`SELECT 1 FROM internal_user_access ia
      JOIN users u ON u.id=ia.user_id
      WHERE ia.user_id=$1 AND ia.status='active' AND u.is_active=true
        AND ia.internal_role IN ('super_admin','admin')`, [userId]);
    if (admin.rows.length) return {mode:'personal',ownerId:userId};

    return {
      mode:'unavailable',code:'CALENDAR_WORKSPACE_ACCESS_REQUIRED',
      message:'Calendar requires an active workspace and membership. Ask your account owner to grant access.',
    };
  }

  async authorized(user: any) {
    const scope = await this.context(user);
    if (scope.mode === 'select_workspace' || scope.mode === 'unavailable') {
      throw new ForbiddenException({code:scope.code,message:scope.message});
    }
    return scope;
  }
}
