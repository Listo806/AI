import { resolveWorkspaceContext } from "../workspaces/workspace-context";
import { leadScopeWhereClause } from "./dashboard-scope-sql";
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { LeadStatus } from '../leads/entities/lead.entity';
import { LeadAIService } from '../leads/lead-ai.service';
import { PropertyStatus } from '../properties/entities/property.entity';

@Injectable()
export class CrmService {
  constructor(
    private readonly db: DatabaseService,
    private readonly leadAI: LeadAIService,
  ) {}

  /**
   * Dashboard / QR scope: admin & super_admin see entire site; owner sees all their teams; others see one team (or personal leads only).
   */
  async resolveDashboardDataScope(
    userId: string,
    teamId: string | null,
    role: string,
  ): Promise<{ isGlobal: boolean; teamIds: string[] }> {
    const r = (role || '').toLowerCase();
    if (r === 'admin' || r === 'super_admin') {
      return { isGlobal: true, teamIds: [] };
    }
    const teamIds = await this.getSummaryTeamIds(userId, teamId, r);
    return { isGlobal: false, teamIds };
  }

  /**
   * Resolve team IDs the user can see in summary: owner = all teams they own or belong to; others = their team_id only.
   */
  private async getSummaryTeamIds(userId: string, teamId: string | null, role: string): Promise<string[]> {
    if (role === 'owner') {
      const { rows } = await this.db.query(
        `SELECT t.id FROM teams t
         WHERE t.owner_id = $1
            OR t.id = (SELECT team_id FROM users WHERE id = $1 AND team_id IS NOT NULL LIMIT 1)`,
        [userId],
      );
      return rows.map((r: { id: string }) => r.id);
    }
    if (teamId) return [teamId];
    return [];
  }

  /**
   * Get dashboard summary (single lightweight endpoint)
   * Returns aggregated stats for leads, properties, and system status.
   * Owner: aggregates across all teams they own or belong to. Others: single team_id.
   */
  async getDashboardSummary(
    userId: string,
    teamId: string | null,
    role: string,
  ) {
    const teamIds = await this.getSummaryTeamIds(userId, teamId, role);

    const workspaceIds = await Promise.all(teamIds.map(id => resolveWorkspaceContext(this.db, id, userId, false)));
    const leadScope = leadScopeWhereClause(false, teamIds, userId, 1, workspaceIds);
    const leadsParams = leadScope.params;
    const leadTeamFilter = `AND ${leadScope.clause}`;

    const leadsQuery = `
      SELECT 
        COUNT(*)::int as total,
        COUNT(*) FILTER (WHERE l.created_at >= NOW() - INTERVAL '7 days')::int as new,
        COUNT(*) FILTER (WHERE l.status = 'qualified')::int as qualified,
        COUNT(*) FILTER (WHERE l.last_contacted_at IS NOT NULL)::int as contacted
      FROM leads l
      WHERE 1=1 ${leadTeamFilter}
    `;

    // Properties use the same resolved account/instance pairs as leads.
    const propTeamFilter =
      teamIds.length > 0
        ? `AND (p.team_id,p.workspace_instance_id) IN (SELECT * FROM unnest($1::uuid[], $2::uuid[]))`
        : 'AND p.team_id IS NULL AND p.created_by = $1';
    const propertiesParams = teamIds.length > 0 ? [teamIds, workspaceIds] : [userId];

    const propertiesQuery = `
      SELECT 
        COUNT(*)::int as total,
        COUNT(*) FILTER (WHERE p.status = 'published')::int as published
      FROM properties p
      WHERE 1=1 ${propTeamFilter}
    `;

    // Deals: team_id IN (…) when user has teams
    const dealsPromise =
      teamIds.length > 0
        ? this.db.query(
            `SELECT
              COUNT(*)::int AS total,
              COALESCE(SUM(value) FILTER (WHERE stage NOT IN ('won', 'lost')), 0)::numeric AS pipeline_value,
              COALESCE(SUM(value) FILTER (WHERE stage = 'won'), 0)::numeric AS won_value,
              COUNT(*) FILTER (WHERE stage = 'new')::int AS "new",
              COUNT(*) FILTER (WHERE stage = 'qualified')::int AS qualified,
              COUNT(*) FILTER (WHERE stage = 'proposal')::int AS proposal,
              COUNT(*) FILTER (WHERE stage = 'negotiation')::int AS negotiation,
              COUNT(*) FILTER (WHERE stage = 'won')::int AS won,
              COUNT(*) FILTER (WHERE stage = 'lost')::int AS lost
             FROM deals WHERE (team_id, workspace_instance_id) IN (SELECT * FROM unnest($1::uuid[], $2::uuid[]))`,
            [teamIds, workspaceIds],
          )
        : Promise.resolve({ rows: [{}] });

    const [leadsResult, propertiesResult, dealsResult] = await Promise.all([
      this.db.query(leadsQuery, leadsParams),
      this.db.query(propertiesQuery, propertiesParams),
      dealsPromise,
    ]);

    const leads = leadsResult.rows[0] || { total: 0, new: 0, qualified: 0, contacted: 0 };
    const properties = propertiesResult.rows[0] || { total: 0, published: 0 };
    const d = dealsResult.rows[0] || {};
    const deals = {
      total: Number(d.total) || 0,
      pipelineValue: Number(d.pipeline_value) || 0,
      wonValue: Number(d.won_value) || 0,
      byStage: {
        new: Number(d.new) || 0,
        qualified: Number(d.qualified) || 0,
        proposal: Number(d.proposal) || 0,
        negotiation: Number(d.negotiation) || 0,
        won: Number(d.won) || 0,
        lost: Number(d.lost) || 0,
      },
    };

    return {
      leads: {
        total: leads.total || 0,
        new: leads.new || 0,
        qualified: leads.qualified || 0,
        contacted: leads.contacted || 0,
      },
      properties: {
        total: properties.total || 0,
        published: properties.published || 0,
      },
      deals,
      system: {
        ai_status: 'active',
        last_sync: new Date().toISOString(),
      },
    };
  }

  /**
   * Get recent leads with AI score logic
   * AI rule: ai_score >= 0.7 → qualified, ai_score < 0.7 → new
   */
  async getRecentLeads(
    userId: string,
    teamId: string | null,
    limit: number = 10,
  ) {
    const workspace = teamId ? await resolveWorkspaceContext(this.db, teamId, userId, false) : null;
    const teamFilter = teamId ? 'AND l.team_id = $2 AND l.workspace_instance_id = $3' : 'AND l.team_id IS NULL AND l.created_by = $2';
    const params = teamId ? [limit, teamId, workspace] : [limit, userId];

    // Note: ai_score column doesn't exist yet in the schema (placeholder for future AI integration)
    // property_id now exists in the schema (added in migration 009)
    const query = `
      SELECT 
        l.id,
        l.name,
        l.email,
        l.phone,
        l.status,
        l.assigned_to as "assignedTo",
        p.id as "propertyId",
        l.created_at as "createdAt",
        l.notes,
        l.source,
        -- AI score (placeholder: 0.0 for new leads, 0.8+ for qualified)
        CASE 
          WHEN l.status = 'qualified' THEN 0.85
          WHEN l.status = 'contacted' THEN 0.65
          WHEN l.status = 'converted' THEN 0.95
          ELSE 0.5
        END as ai_score,
        -- Determine intent from property type if property_id exists, otherwise from source/notes
        CASE 
          WHEN l.property_id IS NOT NULL AND p.type = 'sale' THEN 'buy'
          WHEN l.property_id IS NOT NULL AND p.type = 'rent' THEN 'rent'
          WHEN l.source ILIKE '%buy%' OR l.notes ILIKE '%buy%' THEN 'buy'
          WHEN l.source ILIKE '%rent%' OR l.notes ILIKE '%rent%' THEN 'rent'
          ELSE NULL
        END as intent,
        -- Location from property if property_id exists, otherwise from source/notes
        COALESCE(
          CONCAT(p.city, ', ', p.state),
          l.source,
          NULL
        ) as location
      FROM leads l
      LEFT JOIN properties p ON l.property_id = p.id AND p.team_id IS NOT DISTINCT FROM l.team_id AND ((l.team_id IS NULL AND p.created_by = l.created_by) OR (l.team_id IS NOT NULL AND p.workspace_instance_id=l.workspace_instance_id))
      WHERE 1=1 ${teamFilter}
        AND p.id IS NOT NULL
      ORDER BY l.created_at DESC
      LIMIT $1
    `;

    const result = await this.db.query(query, params);
    const leads = result.rows || [];

    // Process leads with AI score logic
    // AI rule: ai_score >= 0.7 → qualified, ai_score < 0.7 → new
    // Note: Status in DB is the source of truth, ai_score is informational
    const processedLeads = leads.map((lead) => {
      const aiScore = parseFloat(lead.ai_score) || 0;
      return {
        id: lead.id,
        name: lead.name || 'Unnamed Lead',
        intent: lead.intent || null,
        location: lead.location || null,
        property_id: lead.propertyId || null,
        ai_score: aiScore,
        status: lead.status,
        created_at: lead.createdAt,
      };
    });

    if (processedLeads.length === 0) {
      return {
        data: [],
        message: 'No leads yet. AI matching is active.',
        meta: { total: 0 },
      };
    }

    return {
      data: processedLeads,
      meta: { total: processedLeads.length },
    };
  }

  /**
   * Get recent properties with engagement metrics
   */
  async getRecentProperties(
    userId: string,
    teamId: string | null,
    limit: number = 10,
  ) {
    const workspace = teamId ? await resolveWorkspaceContext(this.db, teamId, userId, false) : null;
    const teamFilter = teamId ? 'AND p.team_id = $2 AND p.workspace_instance_id=$3' : 'AND p.team_id IS NULL AND p.created_by = $2';
    const leadFilter = teamId ? 'AND l.team_id = $2 AND l.workspace_instance_id = $3' : 'AND l.team_id IS NULL AND l.created_by = $2';
    const params = teamId ? [limit, teamId, workspace] : [limit, userId];

    const query = `
      SELECT 
        p.id,
        p.title,
        p.status,
        p.created_at as "createdAt",
        p.published_at as "publishedAt",
        CONCAT(
          COALESCE(p.city, ''),
          CASE WHEN p.city IS NOT NULL AND p.state IS NOT NULL THEN ', ' ELSE '' END,
          COALESCE(p.state, '')
        ) as location,
        -- Views count (placeholder: will use analytics_events when available)
        -- For now, return 0 as views are not tracked yet
        0 as views,
        -- Leads generated count (using property_id column from leads table)
        COALESCE((
          SELECT COUNT(*)::int 
          FROM leads l 
          WHERE l.property_id = p.id ${leadFilter}
        ), 0) as leads_generated
      FROM properties p
      WHERE 1=1 ${teamFilter}
      ORDER BY p.created_at DESC
      LIMIT $1
    `;

    const result = await this.db.query(query, params);
    const properties = result.rows || [];

    const processedProperties = properties.map((prop) => ({
      id: prop.id,
      title: prop.title || 'Untitled Property',
      location: prop.location || null,
      status: prop.status,
      views: prop.views || 0,
      leads_generated: prop.leads_generated || 0,
      created_at: prop.createdAt,
    }));

    if (processedProperties.length === 0) {
      return {
        data: [],
        message: 'Upload your first property to start receiving AI-matched leads.',
        meta: { total: 0 },
      };
    }

    return {
      data: processedProperties,
      meta: { total: processedProperties.length },
    };
  }

  /**
   * Get all owner properties (for owner dashboard)
   * Role scoped: owners only see their own properties
   */
  async getOwnerProperties(userId: string, teamId: string | null) {
    const workspace = teamId ? await resolveWorkspaceContext(this.db, teamId, userId, false) : null;
    const scope = teamId ? `p.team_id=$2 AND p.workspace_instance_id=$3` : `p.team_id IS NULL`;
    const query = `
      SELECT 
        p.id,
        p.title,
        p.status,
        p.created_at as "createdAt",
        p.published_at as "publishedAt",
        CONCAT(
          COALESCE(p.city, ''),
          CASE WHEN p.city IS NOT NULL AND p.state IS NOT NULL THEN ', ' ELSE '' END,
          COALESCE(p.state, '')
        ) as location
      FROM properties p
      WHERE p.created_by = $1 AND ${scope}
      ORDER BY p.created_at DESC
    `;

    const result = await this.db.query(query, teamId ? [userId, teamId, workspace] : [userId]);
    const properties = result.rows || [];

    return {
      data: properties.map((prop) => ({
        id: prop.id,
        title: prop.title || 'Untitled Property',
        status: prop.status,
        location: prop.location || null,
        created_at: prop.createdAt,
        published_at: prop.publishedAt || null,
      })),
      meta: { total: properties.length },
    };
  }

  /**
   * Get all owner leads (for owner dashboard)
   * Role scoped: owners only see their own leads
   * Includes associated property information
   */
  async getOwnerLeads(userId: string, teamId: string | null) {
    const workspace = teamId ? await resolveWorkspaceContext(this.db, teamId, userId, false) : null;
    const scope = teamId ? "l.team_id = $2 AND l.workspace_instance_id = $3" : "l.team_id IS NULL";
    const query = `
      SELECT 
        l.id,
        l.name,
        l.email,
        l.phone,
        l.status,
        p.id as "propertyId",
        l.source,
        l.notes,
        l.created_at as "createdAt",
        l.updated_at as "updatedAt",
        l.last_contacted_at as "lastContactedAt",
        l.has_responded as "hasResponded",
        l.last_activity_at as "lastActivityAt",
        l.last_action_type as "lastActionType",
        l.last_action_at as "lastActionAt",
        -- Associated property details
        p.title as "propertyTitle",
        p.price as "propertyPrice",
        p.type as "propertyType",
        p.address as "propertyAddress",
        p.city as "propertyCity",
        p.state as "propertyState"
      FROM leads l
      LEFT JOIN properties p ON l.property_id = p.id AND p.team_id IS NOT DISTINCT FROM l.team_id AND ((l.team_id IS NULL AND p.created_by = l.created_by) OR (l.team_id IS NOT NULL AND p.workspace_instance_id=l.workspace_instance_id))
      WHERE l.created_by = $1 AND ${scope}
      ORDER BY l.created_at DESC
    `;

    const result = await this.db.query(query, teamId ? [userId, teamId, workspace] : [userId]);
    const leads = result.rows || [];

    // Calculate AI metrics for each lead
    const leadsWithAI = leads.map((lead) => {
      const context = {
        status: lead.status as LeadStatus,
        createdAt: lead.createdAt,
        updatedAt: lead.updatedAt,
        lastContactedAt: lead.lastContactedAt || null,
        lastActivityAt: lead.lastActivityAt || lead.lastContactedAt || lead.updatedAt || lead.createdAt,
        lastActionType: lead.lastActionType || null,
        lastActionAt: lead.lastActionAt || null,
        propertyPrice: lead.propertyPrice ? parseFloat(lead.propertyPrice) : null,
        propertyType: lead.propertyType || null,
        phone: lead.phone || null,
        email: lead.email || null,
        source: lead.source || null,
        engagementCount: null, // TODO: Add engagement tracking in future
      };

      const aiMetrics = this.leadAI.calculateLeadAI(context);

      return {
        id: lead.id,
        name: lead.name || 'Unnamed Lead',
        email: lead.email || null,
        phone: lead.phone || null,
        contactInfo: lead.email || lead.phone || 'No contact',
        property: lead.propertyId ? {
          id: lead.propertyId,
          title: lead.propertyTitle || 'Untitled Property',
          address: lead.propertyAddress || null,
          city: lead.propertyCity || null,
          state: lead.propertyState || null,
          price: lead.propertyPrice ? parseFloat(lead.propertyPrice) : null,
          type: lead.propertyType || null,
        } : null,
        source: lead.source || null,
        notes: lead.notes || null,
        status: lead.status,
        createdAt: lead.createdAt,
        updatedAt: lead.updatedAt,
        lastContactedAt: lead.lastContactedAt || null,
        hasResponded: lead.hasResponded || false,
        lastActivityAt: lead.lastActivityAt || null,
        lastActionType: lead.lastActionType || null,
        lastActionAt: lead.lastActionAt || null,
        // AI fields
        aiScore: aiMetrics.aiScore,
        aiTier: aiMetrics.aiTier,
        urgencyState: aiMetrics.urgencyState,
        aiScoreLabel: aiMetrics.aiScoreLabel,
        aiReasonBullets: aiMetrics.aiReasonBullets,
        recommendedAction: aiMetrics.recommendedAction,
        recommendedActionReason: aiMetrics.recommendedActionReason,
        followUpRecommended: aiMetrics.followUpRecommended || false,
        cooldownActive: aiMetrics.cooldownActive || false,
      };
    });

    // Sort leads by: aiTier desc (HOT first) > aiScore desc > createdAt desc
    leadsWithAI.sort((a, b) => {
      // Tier first (HOT > WARM > COLD)
      const tierOrder = { HOT: 1, WARM: 2, COLD: 3 };
      const tierDiff = (tierOrder[a.aiTier] || 4) - (tierOrder[b.aiTier] || 4);
      if (tierDiff !== 0) return tierDiff;

      // Then AI score (descending)
      const scoreDiff = b.aiScore - a.aiScore;
      if (scoreDiff !== 0) return scoreDiff;

      // Then recency (newest first)
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    // Separate hot leads for frontend
    const hotLeads = leadsWithAI.filter(l => l.aiTier === 'HOT');
    const otherLeads = leadsWithAI.filter(l => l.aiTier !== 'HOT');

    return {
      data: leadsWithAI, // Full sorted list
      hotLeads: hotLeads,
      meta: { 
        total: leadsWithAI.length,
        hot: hotLeads.length,
        warm: leadsWithAI.filter(l => l.aiTier === 'WARM').length,
        cold: leadsWithAI.filter(l => l.aiTier === 'COLD').length,
      },
    };
  }
}
