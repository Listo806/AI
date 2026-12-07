import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { resolveWorkspaceContext } from '../../workspaces/workspace-context';

/** AI runtime and knowledge are still account scoped. Fail closed for multiple instances. */
@Injectable()
export class AiWorkspaceScopeGuard implements CanActivate {
  constructor(private readonly db: DatabaseService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user;
    const teamId = user?.teamId;
    const instanceId = await resolveWorkspaceContext(this.db, teamId, user?.id, true);
    const requestedType = request.query?.workspace_id;
    if (requestedType !== undefined) {
      if (typeof requestedType !== 'string') throw new ForbiddenException('Invalid workspace type');
      const { rows } = await this.db.query(`SELECT 1 FROM workspace_entitlements WHERE team_id=$1 AND id=$2 AND workspace_id=$3 AND status='active'`, [teamId, instanceId, requestedType]);
      if (!rows.length) throw new ForbiddenException('Workspace type does not match authorized instance');
    }
    return true;
  }
}
