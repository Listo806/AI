import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

/** Temporary fail-closed boundary for CRM services that still query by team_id.
 * Not a replacement for instance-scoped queries. No billing side effects.
 */
@Injectable()
export class LegacyCrmScopeGuard implements CanActivate {
  constructor(private readonly db: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest().user;
    if (!user?.id) throw new ForbiddenException('Account membership required');
    // Include every account that legacy owner queries can reach, not only the
    // currently selected account. Never trust a workspace ID supplied by a client.
    const { rows } = await this.db.query(`
      SELECT t.id, t.owner_id = $1 AS owner,
        (SELECT count(*)::int FROM workspace_entitlements e WHERE e.team_id = t.id) AS total,
        (SELECT count(*)::int FROM workspace_entitlements e WHERE e.team_id = t.id AND e.status = 'active'
          AND (t.owner_id = $1 OR EXISTS (SELECT 1 FROM workspace_instance_members w
            WHERE w.team_id = t.id AND w.workspace_instance_id = e.id AND w.user_id = $1))) AS allowed,
        (t.owner_id = $1 OR EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = t.id
          AND m.user_id = $1 AND lower(m.status::text) = 'active')) AS member
      FROM teams t WHERE t.owner_id = $1 OR t.id = $2
        OR t.id = (SELECT team_id FROM users WHERE id = $1)
    `, [user.id, user.teamId ?? null]);
    if (!rows.length || rows.some(r => !r.member || r.total !== 1 || r.allowed !== 1)) {
      throw new ForbiddenException({ code: 'workspace_isolation_pending', message: 'CRM access requires an authorized single workspace until instance isolation is complete.' });
    }
    return true;
  }
}
