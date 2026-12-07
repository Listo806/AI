import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { resolveWorkspaceContext } from '../../workspaces/workspace-context';
import { DatabaseService } from '../../database/database.service';

export enum EngagementType {
  LEAD_CREATED = 'lead_created',
  LEAD_UPDATED = 'lead_updated',
  CONTACT_ATTEMPT = 'contact_attempt',
  NOTE_ADDED = 'note_added',
  WHATSAPP_CLICK = 'whatsapp_click',
  CALL_CLICK = 'call_click',
  EMAIL_CLICK = 'email_click',
}

@Injectable()
export class EngagementTrackingService {
  private readonly logger = new Logger(EngagementTrackingService.name);

  constructor(private readonly db: DatabaseService) {}

  private async assertScope(agentId: string, buyerId: string, teamId: string, workspaceId: string) {
    if (!teamId || !workspaceId || await resolveWorkspaceContext(this.db, teamId, agentId, true) !== workspaceId) throw new NotFoundException('Workspace not found');
    const {rows}=await this.db.query(`SELECT 1 FROM leads WHERE assigned_to=$1 AND buyer_id=$2 AND team_id=$3 AND workspace_instance_id=$4 LIMIT 1`,[agentId,buyerId,teamId,workspaceId]);
    if (!rows.length) throw new NotFoundException('Buyer not found');
  }
  async recordEngagement(agentId:string,buyerId:string,engagementType:EngagementType,leadId?:string,metadata?:Record<string,any>,teamId?:string,workspaceId?:string):Promise<void> {
    if (!teamId || !workspaceId || !leadId) throw new BadRequestException('Workspace and lead required');
    if (!Object.values(EngagementType).includes(engagementType)) throw new BadRequestException('Invalid engagement type');
    await this.assertScope(agentId,buyerId,teamId,workspaceId);
    const result=await this.db.query(`INSERT INTO agent_buyer_engagements(agent_id,buyer_id,lead_id,engagement_type,engagement_at,metadata,created_at,team_id,workspace_instance_id)
      SELECT $1,$2,l.id,$5,now(),$6,now(),$3,$4 FROM leads l WHERE l.id=$7 AND l.assigned_to=$1 AND l.buyer_id=$2 AND l.team_id=$3 AND l.workspace_instance_id=$4 RETURNING id`,[agentId,buyerId,teamId,workspaceId,engagementType,metadata?JSON.stringify(metadata):null,leadId]);
    if (!result.rows.length) throw new NotFoundException('Lead not found');
  }
  async hasRecentEngagement(agentId:string,buyerId:string,hours=24,teamId?:string,workspaceId?:string):Promise<boolean> {
    if (!teamId || !workspaceId) throw new BadRequestException('Workspace required');
    if (!Number.isFinite(hours)||hours<0||hours>8760) throw new BadRequestException('Invalid hours');
    await this.assertScope(agentId,buyerId,teamId,workspaceId);
    const {rows}=await this.db.query(`SELECT g.id FROM agent_buyer_engagements g JOIN leads l ON l.id=g.lead_id AND l.buyer_id=g.buyer_id WHERE g.agent_id=$1 AND g.buyer_id=$2 AND g.team_id=$3 AND g.workspace_instance_id=$4 AND l.team_id=$3 AND l.workspace_instance_id=$4 AND l.assigned_to=$1 AND g.engagement_at>=now()-($5::double precision*interval '1 hour') LIMIT 1`,[agentId,buyerId,teamId,workspaceId,hours]);
    await this.assertScope(agentId,buyerId,teamId,workspaceId);
    return rows.length>0;
  }
  async getEngagementHistory(agentId:string,buyerId:string,limit=50,teamId?:string,workspaceId?:string):Promise<any[]> {
    if (!teamId || !workspaceId) throw new BadRequestException('Workspace required');
    if (!Number.isInteger(limit)||limit<1||limit>100) throw new BadRequestException('Invalid limit');
    await this.assertScope(agentId,buyerId,teamId,workspaceId);
    const {rows}=await this.db.query(`SELECT g.id,g.agent_id AS "agentId",g.buyer_id AS "buyerId",g.lead_id AS "leadId",g.engagement_type AS "engagementType",g.engagement_at AS "engagementAt",g.metadata,g.created_at AS "createdAt" FROM agent_buyer_engagements g JOIN leads l ON l.id=g.lead_id AND l.buyer_id=g.buyer_id WHERE g.agent_id=$1 AND g.buyer_id=$2 AND g.team_id=$3 AND g.workspace_instance_id=$4 AND l.team_id=$3 AND l.workspace_instance_id=$4 AND l.assigned_to=$1 ORDER BY g.engagement_at DESC,g.id LIMIT $5`,[agentId,buyerId,teamId,workspaceId,limit]);
    await this.assertScope(agentId,buyerId,teamId,workspaceId);
    return rows.map(row=>({...row,metadata:typeof row.metadata==='string'?JSON.parse(row.metadata):row.metadata}));
  }
}
