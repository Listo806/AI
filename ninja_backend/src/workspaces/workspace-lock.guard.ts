import { CanActivate, ExecutionContext, Injectable, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { WORKSPACE_KEY } from './requires-workspace.decorator';
import { WorkspaceEntitlementsService } from './workspace-entitlements.service';
import { DatabaseService } from '../database/database.service';
import { getWorkspace } from './workspace-registry';

@Injectable()
export class WorkspaceLockGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly entitlements: WorkspaceEntitlementsService, private readonly db: DatabaseService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const type = this.reflector.getAllAndOverride<string>(WORKSPACE_KEY, [context.getHandler(), context.getClass()]);
    if (!type) return true;
    const req = context.switchToHttp().getRequest();
    const user = req.user;
    if ([user?.role, user?.internalRole].some(role => ['super_admin', 'super-admin'].includes(String(role || '').toLowerCase()))) return true;
    const teamId = await this.entitlements.resolveTeamId(user);
    if (!teamId || !user?.id) throw new ForbiddenException('Account membership required');
    // Existing workspace services are still team-scoped. Refuse ambiguous instances
    // until those services can isolate records by instance ID.
    const { rows } = await this.db.query(`SELECT e.id, (NOT EXISTS (SELECT 1 FROM workspace_recurring_contracts rc WHERE rc.team_id=e.team_id AND rc.workspace_instance_id=e.id AND (rc.status NOT IN ('active','past_due') OR rc.next_billing_at IS NULL OR rc.next_billing_at<=now()))) AS billing_allowed,
      (t.owner_id = $2 OR EXISTS (
        SELECT 1 FROM workspace_instance_members m WHERE m.team_id = e.team_id
        AND m.workspace_instance_id = e.id AND m.user_id = $2)) AS allowed
      FROM workspace_entitlements e JOIN teams t ON t.id = e.team_id
      WHERE e.team_id = $1 AND e.workspace_id = $3 AND e.status = 'active'
      AND (t.owner_id = $2 OR EXISTS (SELECT 1 FROM team_members m
        WHERE m.team_id = t.id AND m.user_id = $2 AND LOWER(m.status::text) = 'active'))`, [teamId, user.id, type]);
    if (rows.length > 1) throw new ForbiddenException({ code: 'workspace_isolation_pending', message: 'Multiple instances of this workspace cannot be accessed safely yet.' });
    if (rows.length !== 1 || !rows[0].allowed) throw new ForbiddenException({ code: 'workspace_access_denied', message: `Access to ${getWorkspace(type)?.name || type} requires an active workspace and membership.` });
    if (rows[0].billing_allowed !== true) throw new ForbiddenException({ code: 'workspace_billing_expired', message: 'Workspace billing period has ended. Renew in Account Billing.' });
    req.workspaceInstanceId = rows[0].id;
    return true;
  }
}
