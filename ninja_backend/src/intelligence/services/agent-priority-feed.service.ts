import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { resolveWorkspaceContext } from '../../workspaces/workspace-context';
import { DatabaseService } from '../../database/database.service';
import { TriggerType } from './trigger-evaluation.service';

export enum SuggestedAction {
  CONTACT_BUYER = 'contact_buyer',
  SEND_LISTING = 'send_listing',
  FOLLOW_UP = 'follow_up',
  SCHEDULE_SHOWING = 'schedule_showing',
}

export interface PriorityFeedItem {
  buyerId: string;
  intentScore: number;
  triggerType: TriggerType;
  triggeredAt: Date;
  reason: string;
  matchedListingIds: string[];
  suggestedAction: SuggestedAction;
  cooldownUntil: Date | null;
}

@Injectable()
export class AgentPriorityFeedService {
  private readonly logger = new Logger(AgentPriorityFeedService.name);

  // Trigger priority weights for ranking
  private readonly TRIGGER_WEIGHTS: Record<TriggerType, number> = {
    [TriggerType.INTENT_SPIKE]: 50,
    [TriggerType.NEW_MATCHING_LISTING]: 30,
    [TriggerType.MARKET_SCARCITY]: 20,
  };

  // Default action mapping
  private readonly ACTION_MAPPING: Record<TriggerType, SuggestedAction> = {
    [TriggerType.INTENT_SPIKE]: SuggestedAction.CONTACT_BUYER,
    [TriggerType.NEW_MATCHING_LISTING]: SuggestedAction.SEND_LISTING,
    [TriggerType.MARKET_SCARCITY]: SuggestedAction.SCHEDULE_SHOWING,
  };

  constructor(
    private readonly db: DatabaseService,
  ) {}

  /**
   * Get priority feed for an agent
   * Returns ranked list of buyers with active triggers
   */
  async getPriorityFeed(agentId: string, teamId: string, workspaceId: string): Promise<PriorityFeedItem[]> {
    if (!agentId || !teamId || !workspaceId) throw new NotFoundException('Workspace required');
    if (await resolveWorkspaceContext(this.db, teamId, agentId, true) !== workspaceId) throw new NotFoundException('Workspace not found');
    const feed = await this.db.transaction(async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`priority-feed:${teamId}:${workspaceId}`]);
    const { rows } = await client.query(`SELECT b.buyer_id,b.event_type,b.created_at,b.id,p.zone_id,p.type,p.price,p.bedrooms FROM buyer_events b
      JOIN properties p ON p.id=b.property_id
      WHERE p.team_id=$2 AND p.workspace_instance_id=$3 AND b.created_at<=now()
      AND EXISTS (SELECT 1 FROM leads l WHERE l.buyer_id=b.buyer_id AND l.assigned_to=$1 AND l.team_id=$2 AND l.workspace_instance_id=$3)
      AND NOT EXISTS (SELECT 1 FROM agent_buyer_engagements g JOIN leads l ON l.id=g.lead_id
        WHERE g.team_id=$2 AND g.workspace_instance_id=$3 AND g.agent_id=$1 AND g.buyer_id=b.buyer_id AND l.buyer_id=b.buyer_id AND l.team_id=$2 AND l.workspace_instance_id=$3 AND g.engagement_at>=now()-interval '24 hours')
      ORDER BY b.buyer_id,b.created_at,b.id`, [agentId,teamId,workspaceId]);
    const weights: Record<string,number>={property_search:2,filters_applied:3,listing_view:4,favorite_added:5,favorite_removed:-2,saved_search:8,revisit:6,contacted:25};
    const now=Date.now(), cutoff=now-86400000;
    const states=new Map<string,{score:number;at:number;baseline:number}>();
    const decay=(score:number,from:number,to:number)=>score*Math.pow(0.95,Math.max(0,to-from)/86400000);
    for (const row of rows) {
      if (!Object.prototype.hasOwnProperty.call(weights,row.event_type)) continue;
      const at=new Date(row.created_at).getTime();
      if (!Number.isFinite(at)||at>now) continue;
      const state=states.get(row.buyer_id)||{score:0,at,baseline:0};
      state.score=Math.max(0,Math.min(100,decay(state.score,state.at,at)+weights[row.event_type]));
      state.at=at;
      if(at<=cutoff) state.baseline=decay(state.score,at,cutoff);
      states.set(row.buyer_id,state);
    }
    const items: PriorityFeedItem[]=[];
    for(const [buyerId,state] of states){
      const score=decay(state.score,state.at,now), increase=score-state.baseline;
      if(score<15 || !(increase>=15 || (score>=60 && increase>=10))) continue;
      items.push({buyerId,intentScore:Math.round(score*100)/100,triggerType:TriggerType.INTENT_SPIKE,triggeredAt:new Date(state.at),reason:`Intent score increased by ${increase.toFixed(1)} points in the last 24 hours`,matchedListingIds:[],suggestedAction:SuggestedAction.CONTACT_BUYER,cooldownUntil:null});
    }
    // Preferences are inferred only from recent, scoped property interactions.
    for (const [buyerId,state] of states) {
      const recent=rows.filter(r=>r.buyer_id===buyerId && ['listing_view','revisit','favorite_added','contacted'].includes(r.event_type)).slice(-20);
      if (!recent.length) continue;
      const zones=[...new Set(recent.map(r=>r.zone_id).filter(Boolean))];
      const types=[...new Set(recent.map(r=>r.type).filter(Boolean))];
      const prices=recent.filter(r=>r.price!=null && Number.isFinite(Number(r.price)) && Number(r.price)>0).map(r=>Number(r.price));
      const bedrooms=recent.filter(r=>r.bedrooms!=null && Number.isInteger(Number(r.bedrooms)) && Number(r.bedrooms)>=0).map(r=>Number(r.bedrooms));
      const minPrice=prices.length?Math.min(...prices):null, maxPrice=prices.length?Math.max(...prices):null;
      const minBeds=bedrooms.length?Math.min(...bedrooms):null, maxBeds=bedrooms.length?Math.max(...bedrooms):null;
      const score=Math.round(decay(state.score,state.at,now)*100)/100;
      if (zones.length && types.length) {
        const matches=await client.query(`SELECT p.id,p.title,p.published_at FROM properties p
          WHERE p.team_id=$1 AND p.workspace_instance_id=$2 AND p.status='published'
          AND p.zone_id=ANY($3::uuid[]) AND p.type::text=ANY($4::text[])
          AND ($6::numeric IS NULL OR p.price >= $6) AND ($7::numeric IS NULL OR p.price <= $7)
          AND ($8::int IS NULL OR p.bedrooms >= $8) AND ($9::int IS NULL OR p.bedrooms <= $9)
          AND p.published_at BETWEEN now()-interval '7 days' AND now()
          AND NOT EXISTS (SELECT 1 FROM buyer_property_views v WHERE v.buyer_id=$5 AND v.property_id=p.id)
          ORDER BY p.published_at DESC,p.id LIMIT 10`,[teamId,workspaceId,zones,types,buyerId,minPrice,maxPrice,minBeds,maxBeds]);
        if(matches.rows.length) items.push({buyerId,intentScore:score,triggerType:TriggerType.NEW_MATCHING_LISTING,triggeredAt:new Date(matches.rows[0].published_at),reason:'New listings match recent property types, zones and observed price/bedroom ranges',matchedListingIds:matches.rows.map(r=>r.id),suggestedAction:SuggestedAction.SEND_LISTING,cooldownUntil:null});
      }
      for(const zone of zones){
        const {rows:[inventory]}=await client.query(`SELECT count(*) FILTER (WHERE status='published')::int AS active FROM properties WHERE team_id=$1 AND workspace_instance_id=$2 AND zone_id=$3`,[teamId,workspaceId,zone]);
        const scarce=inventory.active<15;
        const {rows:[previous]}=await client.query(`SELECT is_scarcity,transition_at FROM workspace_zone_scarcity_state WHERE team_id=$1 AND workspace_instance_id=$2 AND zone_id=$3`,[teamId,workspaceId,zone]);
        const transition=previous && previous.is_scarcity!==scarce ? (scarce?new Date():null) : previous?.transition_at??null;
        await client.query(`INSERT INTO workspace_zone_scarcity_state(team_id,workspace_instance_id,zone_id,is_scarcity,transition_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(team_id,workspace_instance_id,zone_id) DO UPDATE SET is_scarcity=excluded.is_scarcity,transition_at=excluded.transition_at`,[teamId,workspaceId,zone,scarce,transition]);
        if(scarce && transition && new Date(transition).getTime()>=now-7*86400000){
          items.push({buyerId,intentScore:score,triggerType:TriggerType.MARKET_SCARCITY,triggeredAt:new Date(transition),reason:`Workspace inventory scarcity: ${inventory.active} active listings in a preferred zone`,matchedListingIds:[],suggestedAction:SuggestedAction.SCHEDULE_SHOWING,cooldownUntil:null});
          break;
        }
      }
    }
    const visible:PriorityFeedItem[]=[];
    for(const item of this.rankFeedItems(items)){
      const {rows:[last]}=await client.query(`SELECT cooldown_until, source_triggered_at FROM workspace_priority_trigger_history WHERE team_id=$1 AND workspace_instance_id=$2 AND agent_id=$3 AND buyer_id=$4 AND trigger_type=$5 ORDER BY triggered_at DESC LIMIT 1`,[teamId,workspaceId,agentId,item.buyerId,item.triggerType]);
      if(last && new Date(last.cooldown_until).getTime()>now) {
        // Refresh must not consume a still-valid trigger or extend its cooldown.
        if(last.source_triggered_at && new Date(last.source_triggered_at).getTime()===item.triggeredAt.getTime()) {
          item.cooldownUntil=new Date(last.cooldown_until);
          visible.push(item);
        }
        continue;
      }
      if(last?.source_triggered_at && new Date(last.source_triggered_at).getTime()>=item.triggeredAt.getTime()) continue;
      item.cooldownUntil=new Date(now+this.getCooldownHours(item.triggerType)*3600000);
      await client.query(`INSERT INTO workspace_priority_trigger_history(team_id,workspace_instance_id,agent_id,buyer_id,trigger_type,cooldown_until,source_triggered_at) VALUES($1,$2,$3,$4,$5,$6,$7)`,[teamId,workspaceId,agentId,item.buyerId,item.triggerType,item.cooldownUntil,item.triggeredAt]);
      visible.push(item);
    }
    return visible;
    });
    if (await resolveWorkspaceContext(this.db, teamId, agentId, true) !== workspaceId) throw new NotFoundException('Workspace changed');
    return feed;
  }

  /**
   * Rank feed items by priority
   * Formula: trigger_priority_weight + (intent_score × 0.6) + recency_boost
   */
  private rankFeedItems(items: PriorityFeedItem[]): PriorityFeedItem[] {
    const now = Date.now();

    const itemsWithScores = items.map((item) => {
      const triggerWeight = this.TRIGGER_WEIGHTS[item.triggerType];
      const intentScoreComponent = item.intentScore * 0.6;

      // Recency boost: exponential decay e^(-hours/24)
      const hoursSinceTrigger = (now - item.triggeredAt.getTime()) / (1000 * 60 * 60);
      const recencyBoost = Math.exp(-hoursSinceTrigger / 24) * 20; // Max 20 points

      const rankScore = triggerWeight + intentScoreComponent + recencyBoost;

      return {
        ...item,
        _rankScore: rankScore, // Internal field for sorting
      };
    });

    // Sort by rank score (descending)
    itemsWithScores.sort((a, b) => b._rankScore - a._rankScore);

    // Remove internal _rankScore field
    return itemsWithScores.map(({ _rankScore, ...item }) => item);
  }

  /**
   * Get cooldown hours for trigger type
   */
  private getCooldownHours(triggerType: TriggerType): number {
    const cooldowns: Record<TriggerType, number> = {
      [TriggerType.INTENT_SPIKE]: 24,
      [TriggerType.NEW_MATCHING_LISTING]: 12,
      [TriggerType.MARKET_SCARCITY]: 48,
    };
    return cooldowns[triggerType];
  }
}
