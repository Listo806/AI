import { ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

/** Temporary account boundary: Business Suite SQL is not yet instance scoped. */
export async function resolveBusinessAccountScope(db: DatabaseService, user: any): Promise<string[]> {
  if (!user?.id) throw new ForbiddenException('Missing authenticated user');
  const privileged = [user.role, user.internalRole].some(role => ['super_admin', 'super-admin'].includes(String(role || '').toLowerCase()));
  if (privileged) return user.teamId ? [user.teamId] : [];
  const { rows } = await db.query(`SELECT t.id,
    (SELECT count(*)::int FROM workspace_entitlements e WHERE e.team_id=t.id) AS total,
    (SELECT count(*)::int FROM workspace_entitlements e WHERE e.team_id=t.id AND e.workspace_id='business' AND e.status='active'
      AND (t.owner_id=$1 OR EXISTS (SELECT 1 FROM workspace_instance_members w WHERE w.team_id=t.id AND w.workspace_instance_id=e.id AND w.user_id=$1))) AS allowed
    FROM teams t WHERE ($2::uuid IS NULL OR t.id=$2)
      AND (t.owner_id=$1 OR EXISTS (SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=$1 AND lower(m.status::text)='active'))`, [user.id, user.teamId ?? null]);
  if (rows.length !== 1 || rows[0].total !== 1 || rows[0].allowed !== 1) {
    throw new ForbiddenException({ code: 'workspace_isolation_pending', message: 'Business Suite requires one authorized active workspace until instance isolation is complete.' });
  }
  return [rows[0].id];
}
