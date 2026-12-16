import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { resolveWorkspaceContext } from "../workspaces/workspace-context";
@Injectable()
export class AestheticLegacyScopeGuard implements CanActivate {
  constructor(private readonly db: DatabaseService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const user=ctx.switchToHttp().getRequest().user;
    const team=user?.teamId || user?.team_id;
    const id=await resolveWorkspaceContext(this.db,team,user?.id,true);
    const {rows}=await this.db.query(`SELECT id FROM workspace_entitlements WHERE team_id=$1 AND id=$2 AND workspace_id='aesthetic-wellness'`,[team,id]);
    if(!rows.length) throw new ForbiddenException("Select an Aesthetic & Wellness workspace.");
    return true;
  }
}
