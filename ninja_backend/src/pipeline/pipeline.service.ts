import { resolveWorkspaceContext, assertWorkspaceAssignee } from "../workspaces/workspace-context";
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { CreateDealDto } from "./dto/create-deal.dto";
import { UpdateDealDto } from "./dto/update-deal.dto";
import { MoveDealDto } from "./dto/move-deal.dto";
import OpenAI from "openai";

const PIPELINE_STAGES = [
  { key: "new", label: "New", color: "#3b82f6", position: 1 },
  { key: "qualified", label: "Qualified", color: "#8b5cf6", position: 2 },
  { key: "proposal", label: "Proposal", color: "#f59e0b", position: 3 },
  { key: "negotiation", label: "Negotiation", color: "#06b6d4", position: 4 },
  { key: "won", label: "Won", color: "#22c55e", position: 5 },
  { key: "lost", label: "Lost", color: "#ef4444", position: 6 },
];

@Injectable()
export class PipelineService {
  private openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });
  constructor(private readonly db: DatabaseService) {}

  private async getScope(userId: string, teamId?: string | null, agentId = "all", workspaceId?: string) {
    const params: any[] = [];

    if (teamId) {
      params.push(teamId, await resolveWorkspaceContext(this.db, teamId, userId, false));

      let where = `d.team_id = $1 AND d.workspace_instance_id = $2`;

      if (agentId && agentId !== "all") {
        params.push(agentId);
        where += ` AND d.assigned_to = $${params.length}`;
      }

      if (workspaceId && workspaceId !== params[1]) throw new ForbiddenException("Select the active workspace first");
      return { where, params };
    }

    params.push(userId);

    let where = `d.team_id IS NULL AND d.workspace_instance_id IS NULL AND d.created_by = $1`;

    if (agentId && agentId !== "all") {
      params.push(agentId);
      where += ` AND d.assigned_to = $${params.length}`;
    }

    if (workspaceId) { params.push(workspaceId); where += ` AND d.workspace_id = $${params.length}::uuid`; }
    return { where, params };
  }


  async getWorkspaces(userId: string, teamId?: string | null) {
    // Only expose workspace IDs already associated with deals the caller can access.
    // Empty workspaces must be provisioned by the workspace module, not guessed here.
    const scope = await this.getScope(userId, teamId);
    const { rows } = await this.db.query(`SELECT DISTINCT d.workspace_instance_id::text AS id
      FROM deals d WHERE ${scope.where} AND d.workspace_instance_id IS NOT NULL
      ORDER BY id`, scope.params);
    return rows;
  }

  // The current data model has one configured pipeline per workspace.
  // Expose actual accessible workspace pipelines; never invent extra pipelines.
  async listPipelines(userId: string, teamId?: string | null, workspaceId?: string) {
    const scope = await this.getScope(userId, teamId, 'all', workspaceId);
    const { rows } = await this.db.query(`
      SELECT DISTINCT d.workspace_instance_id::text AS "workspaceId"
      FROM deals d WHERE ${scope.where} AND d.workspace_instance_id IS NOT NULL
      ORDER BY "workspaceId"`, scope.params);
    return rows.map((row: any) => ({
      id: `workspace:${row.workspaceId}`, workspaceId: row.workspaceId,
      name: 'Main Pipeline', isDefault: true,
    }));
  }

  async assignDeal(id: string, assigneeId: string, userId: string, teamId?: string | null) {
    const deal = await this.findDealForUser(id, userId, teamId);
    if (!teamId || deal.teamId !== teamId) {
      throw new ForbiddenException('Deal is not in your active team');
    }
    const { rows: members } = await this.db.query(`
      SELECT u.id FROM users u JOIN teams t ON t.id=$2::uuid
      WHERE u.id=$1::uuid AND u.is_active=true AND (t.owner_id=u.id OR (
        EXISTS (SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=u.id AND lower(m.status::text)='active')
        AND EXISTS (SELECT 1 FROM workspace_instance_members w WHERE w.team_id=t.id AND w.user_id=u.id AND w.workspace_instance_id=$3))) LIMIT 1`,
      [assigneeId, teamId, deal.workspaceInstanceId]);
    if (!members.length) throw new ForbiddenException('Assignee is not an active member of this team');
    const { rows } = await this.db.query(`
      UPDATE deals SET assigned_to=$1::uuid, updated_at=NOW()
      WHERE id=$2::uuid AND team_id=$3::uuid AND workspace_instance_id=$4
      RETURNING id, assigned_to AS "assignedTo", team_id AS "teamId"`,
      [assigneeId, id, teamId, deal.workspaceInstanceId]);
    if (!rows.length) throw new NotFoundException('Deal not found');
    await this.createEvent({ eventType: 'deal.updated', entityId: id, userId, teamId,
      metadata: { action: 'assigned', assignedTo: assigneeId } });
    return rows[0];
  }

  async getConfiguredStages(userId: string, teamId?: string | null, workspaceId?: string) {
    if (!teamId) return PIPELINE_STAGES;
    const instance = await resolveWorkspaceContext(this.db, teamId, userId, false);
    if (workspaceId && workspaceId !== instance) {
      throw new ForbiddenException('Workspace not accessible for this pipeline');
    }
    const { rows } = await this.db.query(`SELECT stage_key AS key, label, color, position
      FROM pipeline_instance_stages WHERE team_id=$1 AND workspace_instance_id=$2 ORDER BY position`, [teamId, instance]);
    return rows.length ? rows : PIPELINE_STAGES;
  }

  async saveConfiguredStages(userId: string, teamId: string | null | undefined, workspaceId: string,
    stages: Array<{key:string;label:string;color?:string}>) {
    if (!teamId) throw new ForbiddenException('Account required');
    await this.getConfiguredStages(userId, teamId, workspaceId);
    const instance = await resolveWorkspaceContext(this.db, teamId, userId, false);
    // Existing deals CHECK and AI metrics require the six canonical keys.
    if (!Array.isArray(stages) || stages.length !== PIPELINE_STAGES.length ||
        stages.some(s => !s || !PIPELINE_STAGES.some(p => p.key === s.key) || typeof s.label !== 'string' || !s.label.trim() || s.label.length > 80) ||
        new Set(stages.map(s=>s.key)).size !== stages.length) {
      throw new ForbiddenException('All six canonical stages are required');
    }
    await this.db.transaction(async (client) => {
      const { rows } = await client.query(`SELECT e.id FROM workspace_entitlements e JOIN teams t ON t.id=e.team_id
        WHERE e.team_id=$1 AND e.id=$2 AND e.status='active' AND t.owner_id=$3 FOR UPDATE OF e`, [teamId, instance, userId]);
      if (!rows.length) throw new ForbiddenException('Only the account owner can configure stages');
      await client.query('DELETE FROM pipeline_instance_stages WHERE team_id=$1 AND workspace_instance_id=$2', [teamId, instance]);
      for (let i=0; i<stages.length; i++) {
        const stage=stages[i];
        await client.query(`INSERT INTO pipeline_instance_stages(team_id,workspace_instance_id,stage_key,label,color,position)
          VALUES($1,$2,$3,$4,$5,$6)`, [teamId,instance,stage.key,stage.label.trim(),
          /^#[0-9a-fA-F]{6}$/.test(stage.color||'') ? stage.color : '#3b82f6',i+1]);
      }
    });
    return this.getConfiguredStages(userId,teamId,workspaceId);
  }

  private formatMoney(value: any) {
    const amount = Number(value || 0);

    if (amount >= 1000000) return `$${(amount / 1000000).toFixed(1)}M`;
    if (amount >= 1000) return `$${Math.round(amount / 1000)}K`;

    return `$${amount.toLocaleString()}`;
  }

  private formatTimeAgo(value: any) {
    if (!value) return "Recently updated";

    const date = new Date(value);
    const seconds = Math.floor((Date.now() - date.getTime()) / 1000);

    if (seconds < 60) return "Just now";

    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes} min ago`;

    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} hour${hours > 1 ? "s" : ""} ago`;

    const days = Math.floor(hours / 24);
    if (days < 30) return `${days} day${days > 1 ? "s" : ""} ago`;

    const months = Math.floor(days / 30);
    if (months < 12) return `${months} month${months > 1 ? "s" : ""} ago`;

    const years = Math.floor(months / 12);
    return `${years} year${years > 1 ? "s" : ""} ago`;
  }

  private getInitials(name = "") {
    return (
      String(name)
        .split(" ")
        .filter(Boolean)
        .slice(0, 2)
        .map((item) => item[0])
        .join("")
        .toUpperCase() || "D"
    );
  }

  private getStageTitle(stage: string) {
    const map: Record<string, string> = {
      new: "New",
      qualified: "Qualified",
      proposal: "Proposal",
      negotiation: "Negotiation",
      won: "Won",
      lost: "Lost",
    };

    return map[stage] || stage;
  }

  private getDealScore(deal: any) {
    if (deal.stage === "won") return 100;
    if (deal.stage === "lost") return 22;
    if (deal.leadPriority === "high") return 91;
    if (deal.leadPriority === "medium") return 72;
    if (deal.stage === "negotiation") return 84;
    if (deal.stage === "proposal") return 78;
    if (deal.stage === "qualified") return 68;

    return 58;
  }

  private getDealTag(score: number, stage: string) {
    if (stage === "won") return "Won";
    if (stage === "lost") return "Lost";
    if (score >= 80) return "Hot";
    if (score >= 50) return "Warm";
    return "Cool";
  }

  private getNextAction(stage: string) {
    const map: Record<string, string> = {
      new: "Call now",
      qualified: "Schedule tour",
      proposal: "Follow up",
      negotiation: "Send offer",
      won: "Closed",
      lost: "Review reason",
    };

    return map[stage] || "Follow up";
  }

  private calcGrowth(current: number, previous: number) {
    if (!previous && current > 0) return 100;
    if (!previous) return 0;

    return Math.round(((current - previous) / previous) * 100);
  }

  private getTrend(
    current: number,
    previous: number,
    compareLabel: string,
    positiveGood = true,
    minPreviousForPercent = 1,
  ) {
    if (previous < minPreviousForPercent && current > 0) {
      return {
        direction: "up",
        icon: "↑",
        value: null,
        compareLabel,
        text: "New this period",
        className: positiveGood ? "text-green" : "text-red",
      };
    }

    if (current > previous) {
      const value = Math.abs(this.calcGrowth(current, previous));

      return {
        direction: "up",
        icon: "↑",
        value,
        compareLabel,
        text: `↑ ${value}% ${compareLabel}`,
        className: positiveGood ? "text-green" : "text-red",
      };
    }

    if (current < previous) {
      const value = Math.abs(this.calcGrowth(current, previous));

      return {
        direction: "down",
        icon: "↓",
        value,
        compareLabel,
        text: `↓ ${value}% ${compareLabel}`,
        className: positiveGood ? "text-red" : "text-green",
      };
    }

    return {
      direction: "flat",
      icon: "→",
      value: 0,
      compareLabel,
      text: `→ 0% ${compareLabel}`,
      className: "text-slate",
    };
  }

  private getConfidenceTrend(aiCloseScore: number) {
    if (aiCloseScore >= 80) {
      return {
        direction: "up",
        icon: "↑",
        value: aiCloseScore,
        text: "↑ High Confidence",
        className: "text-green",
      };
    }

    if (aiCloseScore >= 50) {
      return {
        direction: "flat",
        icon: "→",
        value: aiCloseScore,
        text: "→ Medium Confidence",
        className: "text-orange",
      };
    }

    return {
      direction: "down",
      icon: "↓",
      value: aiCloseScore,
      text: "↓ Low Confidence",
      className: "text-red",
    };
  }

  private getForecastPeriodSql(range = "month") {
    switch (range) {
      case "week":
        return {
          range: "week",
          label: "This Week",
          currentStart: "date_trunc('week', NOW())",
          previousStart: "date_trunc('week', NOW() - interval '1 week')",
          previousEnd: "date_trunc('week', NOW())",
          trendLabel: "vs last week",
        };

      case "quarter":
        return {
          range: "quarter",
          label: "This Quarter",
          currentStart: "date_trunc('quarter', NOW())",
          previousStart: "date_trunc('quarter', NOW() - interval '3 months')",
          previousEnd: "date_trunc('quarter', NOW())",
          trendLabel: "vs last quarter",
        };

      case "year":
        return {
          range: "year",
          label: "This Year",
          currentStart: "date_trunc('year', NOW())",
          previousStart: "date_trunc('year', NOW() - interval '1 year')",
          previousEnd: "date_trunc('year', NOW())",
          trendLabel: "vs last year",
        };

      case "month":
      default:
        return {
          range: "month",
          label: "This Month",
          currentStart: "date_trunc('month', NOW())",
          previousStart: "date_trunc('month', NOW() - interval '1 month')",
          previousEnd: "date_trunc('month', NOW())",
          trendLabel: "vs last month",
        };
    }
  }

  private async getPeriodSummary(
    scope: { where: string; params: any[] },
    period: any,
  ) {
    const { rows } = await this.db.query(
      `
      WITH scoped_deals AS (
        SELECT *
        FROM deals d
        WHERE ${scope.where}
      ),
      current_period AS (
        SELECT *
        FROM scoped_deals
        WHERE created_at >= ${period.currentStart}
      ),
      previous_period AS (
        SELECT *
        FROM scoped_deals
        WHERE created_at >= ${period.previousStart}
          AND created_at < ${period.previousEnd}
      )
      SELECT
        COUNT(*)::int AS "totalDeals",

        COUNT(*) FILTER (
          WHERE created_at >= ${period.currentStart}
        )::int AS "newDealsThisPeriod",

        COALESCE(SUM(value), 0)::numeric AS "pipelineValue",

        COALESCE(SUM(value) FILTER (
          WHERE stage = 'won'
            AND updated_at >= ${period.currentStart}
        ), 0)::numeric AS "wonThisPeriod",

        COUNT(*) FILTER (
          WHERE stage = 'negotiation'
        )::int AS "activeNegotiations",

        COUNT(*) FILTER (
          WHERE stage NOT IN ('won', 'lost')
            AND updated_at < NOW() - interval '7 days'
        )::int AS "stuckDeals",

        COUNT(*) FILTER (
          WHERE stage = 'won'
        )::int AS "wonDeals",

        COUNT(*) FILTER (
          WHERE stage = 'lost'
        )::int AS "lostDeals",

        COUNT(*) FILTER (
          WHERE stage NOT IN ('won', 'lost')
        )::int AS "openDeals",

        COALESCE(SUM(value) FILTER (
          WHERE stage NOT IN ('won', 'lost')
        ), 0)::numeric AS "openValue",

        COALESCE(SUM(value) FILTER (
          WHERE stage = 'won'
        ), 0)::numeric AS "wonValue",

        COALESCE(SUM(value) FILTER (
          WHERE stage NOT IN ('won', 'lost')
            AND updated_at < NOW() - interval '7 days'
        ), 0)::numeric AS "revenueAtRisk",

        COALESCE(AVG(value), 0)::numeric AS "averageDeal",

        (
          SELECT COUNT(*)::int
          FROM current_period
        ) AS "currentPeriodDeals",

        (
          SELECT COUNT(*)::int
          FROM previous_period
        ) AS "previousPeriodDeals",

        (
          SELECT COALESCE(SUM(value), 0)::numeric
          FROM current_period
        ) AS "currentPeriodValue",

        (
          SELECT COALESCE(SUM(value), 0)::numeric
          FROM previous_period
        ) AS "previousPeriodValue",

        (
          SELECT COUNT(*)::int
          FROM current_period
          WHERE stage = 'won'
        ) AS "currentPeriodClosings",

        (
          SELECT COUNT(*)::int
          FROM previous_period
          WHERE stage = 'won'
        ) AS "previousPeriodClosings",

        (
          SELECT COALESCE(SUM(value), 0)::numeric
          FROM current_period
          WHERE stage = 'won'
        ) AS "currentPeriodWonValue",

        (
          SELECT COALESCE(SUM(value), 0)::numeric
          FROM previous_period
          WHERE stage = 'won'
        ) AS "previousPeriodWonValue"

      FROM scoped_deals
      `,
      scope.params,
    );

    return rows[0] || {};
  }

  async getPipeline(userId: string, teamId?: string | null) {
    const scope = await this.getScope(userId, teamId);

    const { rows } = await this.db.query(
      `
      SELECT
        d.id,
        d.name,
        d.value,
        d.stage,
        d.position,
        d.notes,
        d.lead_id AS "leadId",
        d.team_id AS "teamId",
        d.created_by AS "createdBy",
        d.assigned_to AS "assignedTo",
        d.created_at AS "createdAt",
        d.updated_at AS "updatedAt",

        l.name AS "leadName",
        l.email AS "leadEmail",
        l.phone AS "leadPhone",
        l.status AS "leadStatus",
        l.priority AS "leadPriority",

        u.name AS "assignedName",
        u.email AS "assignedEmail"

      FROM deals d
      LEFT JOIN leads l ON l.id = d.lead_id AND l.team_id IS NOT DISTINCT FROM d.team_id AND l.workspace_instance_id IS NOT DISTINCT FROM d.workspace_instance_id
      LEFT JOIN users u ON u.id = d.assigned_to
      WHERE ${scope.where}
      ORDER BY d.position ASC, d.created_at DESC
      `,
      scope.params,
    );

    return (await this.getConfiguredStages(userId, teamId)).map((stage) => {
      const deals = rows.filter((deal) => deal.stage === stage.key);

      return {
        id: stage.key,
        key: stage.key,
        name: stage.label,
        color: stage.color,
        position: stage.position,
        totalDeals: deals.length,
        totalValue: deals.reduce(
          (sum, deal) => sum + Number(deal.value || 0),
          0,
        ),
        deals: deals.map((deal) => ({
          id: deal.id,
          name: deal.name,
          value: Number(deal.value || 0),
          stage: deal.stage,
          position: deal.position,
          notes: deal.notes,
          leadId: deal.leadId,
          createdAt: deal.createdAt,
          updatedAt: deal.updatedAt,
          lead: deal.leadId
            ? {
                id: deal.leadId,
                name: deal.leadName,
                email: deal.leadEmail,
                phone: deal.leadPhone,
                status: deal.leadStatus,
                priority: deal.leadPriority,
              }
            : null,
          assignedTo: deal.assignedTo,
          assignedUser: deal.assignedTo
            ? {
                id: deal.assignedTo,
                name: deal.assignedName,
                email: deal.assignedEmail,
              }
            : null,
        })),
      };
    });
  }

  async getSummary(userId: string, teamId?: string | null) {
    const dashboard = await this.getDashboard(userId, teamId, "month");
    return dashboard.summary;
  }

  async getDashboard(
    userId: string,
    teamId?: string | null,
    forecastRange = "month",
    agentId = "all",
    workspaceId?: string,
  ) {
    const scope = await this.getScope(userId, teamId, agentId, workspaceId);

    const configuredStages = await this.getConfiguredStages(userId, teamId, workspaceId);
    const statsPeriod = this.getForecastPeriodSql("month");
    const forecastPeriod = this.getForecastPeriodSql(forecastRange);

    const { rows: deals } = await this.db.query(
      `
      SELECT
        d.id,
        d.name,
        COALESCE(d.value, 0) AS value,
        COALESCE(d.stage, 'new') AS stage,
        COALESCE(d.position, 0) AS position,
        d.notes,
        d.lead_id AS "leadId",
        d.team_id AS "teamId",
        d.created_by AS "createdBy",
        d.assigned_to AS "assignedTo",
        d.created_at AS "createdAt",
        d.updated_at AS "updatedAt",

        l.name AS "leadName",
        l.email AS "leadEmail",
        l.phone AS "leadPhone",
        l.status AS "leadStatus",
        l.priority AS "leadPriority",
        score_event.metadata AS "latestScoreMetadata",
        score_event.created_at AS "latestScoreAt"

      FROM deals d
      LEFT JOIN leads l ON l.id = d.lead_id AND l.team_id IS NOT DISTINCT FROM d.team_id AND l.workspace_instance_id IS NOT DISTINCT FROM d.workspace_instance_id
      LEFT JOIN LATERAL (
            SELECT metadata, created_at
            FROM events e
            WHERE e.entity_type = 'deal'
                AND e.entity_id = d.id AND e.team_id IS NOT DISTINCT FROM d.team_id AND e.workspace_instance_id IS NOT DISTINCT FROM d.workspace_instance_id
                AND e.event_type = 'deal.ai_score_reviewed'
            ORDER BY e.created_at DESC
            LIMIT 1
            ) score_event ON true
      WHERE ${scope.where}
      ORDER BY d.position ASC, d.created_at DESC
      `,
      scope.params,
    );

    // Scoped, database-derived operational metrics. A deal's updated_at is a
    // last-activity timestamp, not a reliable stage-entry timestamp; report
    // stage age only where a stage-move event can establish entry time.
    const { rows: operationalRows } = await this.db.query(`
      SELECT
        COUNT(*) FILTER (
          WHERE d.stage NOT IN ('won', 'lost')
            AND d.updated_at < NOW() - INTERVAL '7 days'
        )::int AS "staleOpenItems",
        COUNT(*) FILTER (
          WHERE d.stage NOT IN ('won', 'lost')
            AND d.created_at >= NOW() - INTERVAL '30 days'
        )::int AS "addedThisPeriod",
        COUNT(*) FILTER (
          WHERE d.stage = 'won'
            AND d.updated_at >= NOW() - INTERVAL '30 days'
        )::int AS "completedThisPeriod"
      FROM deals d WHERE ${scope.where}
    `, scope.params);
    const operationalMetrics = {
      ...operationalRows[0],
      // Deal follow-up due dates are not stored in the deals schema.
      // Keep null until a scoped appointment/task due-date source is integrated.
      overdueFollowUps: null as number | null,
      averageTimeInStageDays: null as number | null,
    };
    // Stage transitions are recorded in events by moveDeal(). Use the most
    // recent transition INTO the current stage; otherwise use deal creation
    // only if no stage-change history exists. This avoids using updated_at,
    // which also changes on unrelated edits and AI actions.
    const { rows: stageAgeRows } = await this.db.query(`
      SELECT ROUND(AVG(EXTRACT(EPOCH FROM (NOW() - COALESCE(
        CASE WHEN history.move_count = 0 THEN d.created_at END,
        CASE WHEN history.latest_stage = d.stage THEN history.latest_moved_at END
      ))) / 86400)::numeric, 1) AS "averageDays"
      FROM deals d
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS move_count,
          (ARRAY_AGG(e.metadata->>'newStage' ORDER BY e.created_at DESC))[1] AS latest_stage,
          MAX(e.created_at) AS latest_moved_at
        FROM events e
        WHERE e.entity_type = 'deal' AND e.entity_id = d.id AND e.team_id IS NOT DISTINCT FROM d.team_id AND e.workspace_instance_id IS NOT DISTINCT FROM d.workspace_instance_id
          AND e.event_type = 'deal.stage_changed'
      ) history ON TRUE
      WHERE ${scope.where} AND d.stage NOT IN ('won', 'lost')
    `, scope.params);
    const stageAverage = stageAgeRows[0]?.averageDays;
    operationalMetrics.averageTimeInStageDays = stageAverage == null
      ? null : Number(stageAverage);
    // A follow-up belongs to a deal only through its lead_id. Count distinct
    // overdue tasks, scoped to the same deals as this dashboard.
    const { rows: overdueRows } = await this.db.query(`
      SELECT COUNT(DISTINCT t.id)::int AS "count"
      FROM lead_tasks t
      WHERE t.due_date < NOW()
        AND t.status IN ('pending', 'in_progress')
        AND EXISTS (
          SELECT 1 FROM deals d
          WHERE d.lead_id = t.lead_id
            AND d.team_id IS NOT DISTINCT FROM t.team_id
            AND d.workspace_instance_id IS NOT DISTINCT FROM t.workspace_instance_id
            AND d.stage NOT IN ('won', 'lost')
            AND ${scope.where}
        )
    `, scope.params);
    operationalMetrics.overdueFollowUps = Number(overdueRows[0]?.count ?? 0);

    // Per-stage average age uses the latest actual move event, or the deal
    // creation timestamp if the deal has never moved. No updated_at proxy.
    const { rows: stageRows } = await this.db.query(`
      SELECT d.stage, COUNT(*)::int AS "items",
        ROUND(AVG(EXTRACT(EPOCH FROM (NOW() - COALESCE(
          CASE WHEN history.move_count = 0 THEN d.created_at END,
          CASE WHEN history.latest_stage = d.stage THEN history.latest_moved_at END
        ))) / 86400)::numeric, 1) AS "averageDays"
      FROM deals d
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS move_count,
          (ARRAY_AGG(e.metadata->>'newStage' ORDER BY e.created_at DESC))[1] AS latest_stage,
          MAX(e.created_at) AS latest_moved_at
        FROM events e
        WHERE e.entity_type = 'deal' AND e.entity_id = d.id AND e.team_id IS NOT DISTINCT FROM d.team_id AND e.workspace_instance_id IS NOT DISTINCT FROM d.workspace_instance_id
          AND e.event_type = 'deal.stage_changed'
      ) history ON TRUE
      WHERE ${scope.where}
      GROUP BY d.stage
    `, scope.params);
    const stagePerformance = stageRows.map((row: any) => ({
      stage: row.stage,
      items: Number(row.items),
      averageTimeInStageDays: row.averageDays == null ? null : Number(row.averageDays),
    }));

    // Marketing automations are team-scoped, not workspace-scoped. Expose
    // observed status only, never infer that a scheduled job is healthy.
    const automationHealth = [] as Array<{title: string; state: string; lastRunAt?: string | null}>;
    if (teamId && (await this.db.query(`SELECT COUNT(*)::int AS count FROM workspace_entitlements WHERE team_id=$1`, [teamId])).rows[0]?.count === 1) {
      const { rows: automationRows } = await this.db.query(`
        SELECT a.name, a.status, a.last_run_at AS "lastRunAt",
          r.status AS "lastRunStatus"
        FROM mkt_automations a
        LEFT JOIN LATERAL (
          SELECT status FROM mkt_automation_runs r
          WHERE r.automation_id = a.id AND r.team_id = a.team_id
          ORDER BY r.created_at DESC LIMIT 1
        ) r ON TRUE
        WHERE a.team_id = $1
        ORDER BY a.name ASC
      `, [teamId]);
      for (const row of automationRows) {
        automationHealth.push({
          title: row.name || 'Automation',
          state: String(row.status).toLowerCase() !== 'active' ? 'Disabled'
            : !row.lastRunAt ? 'Not run'
            : ['failed', 'error'].includes(String(row.lastRunStatus).toLowerCase()) ? 'Failed'
            : ['applied', 'succeeded', 'success', 'completed'].includes(String(row.lastRunStatus).toLowerCase()) ? 'Last run succeeded'
            : 'Unknown',
          lastRunAt: row.lastRunAt,
        });
      }
    }
    const statsSummary = await this.getPeriodSummary(scope, statsPeriod);
    const forecastSummary = await this.getPeriodSummary(scope, forecastPeriod);

    const totalDeals = Number(statsSummary.totalDeals || 0);
    const wonDeals = Number(statsSummary.wonDeals || 0);
    const lostDeals = Number(statsSummary.lostDeals || 0);
    const openDeals = Number(statsSummary.openDeals || 0);
    const activeNegotiations = Number(statsSummary.activeNegotiations || 0);
    const stuckDeals = Number(statsSummary.stuckDeals || 0);

    const conversionRate = totalDeals
      ? Math.round((wonDeals / totalDeals) * 100)
      : 0;

    const aiCloseScore = Math.min(
      100,
      Math.max(
        0,
        Math.round(conversionRate + activeNegotiations * 2 - stuckDeals * 3),
      ),
    );

    const dealsTrend = this.getTrend(
      Number(statsSummary.currentPeriodDeals || 0),
      Number(statsSummary.previousPeriodDeals || 0),
      statsPeriod.trendLabel,
    );

    const pipelineTrend = this.getTrend(
      Number(statsSummary.currentPeriodValue || 0),
      Number(statsSummary.previousPeriodValue || 0),
      statsPeriod.trendLabel,
      true,
      1000,
    );

    const wonTrend = this.getTrend(
      Number(statsSummary.currentPeriodWonValue || 0),
      Number(statsSummary.previousPeriodWonValue || 0),
      statsPeriod.trendLabel,
      true,
      1000,
    );

    const riskTrend = this.getTrend(
      Number(statsSummary.revenueAtRisk || 0),
      Number(statsSummary.openValue || 0),
      "of open value",
      false,
      1000,
    );

    const forecastRevenueTrend = this.getTrend(
      Number(forecastSummary.currentPeriodValue || 0),
      Number(forecastSummary.previousPeriodValue || 0),
      forecastPeriod.trendLabel,
      true,
      1000,
    );

    const forecastClosingsTrend = this.getTrend(
      Number(forecastSummary.currentPeriodClosings || 0),
      Number(forecastSummary.previousPeriodClosings || 0),
      forecastPeriod.trendLabel,
    );

    const forecastVelocityTrend = this.getTrend(
      Number(forecastSummary.currentPeriodValue || 0),
      Number(forecastSummary.previousPeriodValue || 0),
      forecastPeriod.trendLabel,
      true,
      1000,
    );

    const confidenceTrend = this.getConfidenceTrend(aiCloseScore);

    const stats = [
      {
        title: "Total Deals",
        value: totalDeals,
        change: dealsTrend.text,
        trend: dealsTrend,
        iconKey: "users",
        className: "blue",
        changeClass: dealsTrend.className,
      },
      {
        title: "Pipeline Value",
        value: this.formatMoney(statsSummary.pipelineValue),
        change: pipelineTrend.text,
        trend: pipelineTrend,
        iconKey: "dollar",
        className: "green",
        changeClass: pipelineTrend.className,
      },
      {
        title: "Won This Month",
        value: this.formatMoney(statsSummary.wonThisPeriod),
        change: wonTrend.text,
        trend: wonTrend,
        iconKey: "check",
        className: "purple",
        changeClass: wonTrend.className,
      },
      {
        title: "Active Negotiations",
        value: activeNegotiations,
        change: `${stuckDeals} stuck deals`,
        trend: {
          direction: stuckDeals > 0 ? "down" : "flat",
          icon: stuckDeals > 0 ? "↓" : "→",
          value: stuckDeals,
          text: `${stuckDeals} stuck deals`,
          className: stuckDeals > 0 ? "text-orange" : "text-green",
        },
        iconKey: "flame",
        className: "orange",
        changeClass: stuckDeals > 0 ? "text-orange" : "text-green",
      },
      {
        title: "AI Close Score",
        value: `${aiCloseScore}%`,
        change: confidenceTrend.text,
        trend: confidenceTrend,
        iconKey: "bot",
        className: "cyan",
        changeClass: confidenceTrend.className,
      },
      {
        title: "Revenue At Risk",
        value: this.formatMoney(statsSummary.revenueAtRisk),
        change: riskTrend.text,
        trend: riskTrend,
        iconKey: "alert",
        className: "pink",
        changeClass: riskTrend.className,
      },
    ];

    const columns = configuredStages.map((stage) => {
      const stageDeals = deals.filter((deal) => deal.stage === stage.key);
      const totalValue = stageDeals.reduce(
        (sum, deal) => sum + Number(deal.value || 0),
        0,
      );

      return {
        id: stage.key,
        title: stage.label,
        count: stageDeals.length,
        amount: this.formatMoney(totalValue),
        insight:
          stageDeals.length > 0
            ? `${stageDeals.length} active deal${stageDeals.length > 1 ? "s" : ""}`
            : "No active deals",
        deals: stageDeals.map((deal) => {
          const displayName = deal.leadName || deal.name || "Unnamed Deal";
          const aiMetadata = deal.latestScoreMetadata || {};
          const score = Number(aiMetadata.score || this.getDealScore(deal));
          const tag = aiMetadata.tag || this.getDealTag(score, deal.stage);
          const risk =
            aiMetadata.risk ||
            (score >= 80 ? "Low" : score >= 50 ? "Medium" : "High");

          const suggestedSteps = Array.isArray(aiMetadata.nextActions)
            ? aiMetadata.nextActions
            : [
                {
                  title: this.getNextAction(deal.stage),
                  impact: score >= 80 ? "high" : "medium",
                  impactLabel: score >= 80 ? "High impact" : "Medium impact",
                },
                {
                  title:
                    deal.stage === "new"
                      ? "Make first contact"
                      : "Follow up with buyer",
                  impact: "medium",
                  impactLabel: "Medium impact",
                },
              ];

          return {
            id: deal.id,
            name: displayName,
            property:
              deal.leadEmail ||
              deal.leadPhone ||
              deal.notes ||
              "No contact info",
            amount: this.formatMoney(deal.value),
            score: `${score}%`,
            tag,
            action: this.getNextAction(deal.stage),
            time: this.formatTimeAgo(deal.updatedAt || deal.createdAt),
            avatarClass: "avatar-blue",
            avatarInitials: this.getInitials(displayName),
            stage: deal.stage,
            leadId: deal.leadId,
            value: Number(deal.value || 0),
            risk,
            suggestedSteps,
            aiReason: aiMetadata.reason || null,
            aiScoredAt: deal.latestScoreAt || null,
            createdAt: deal.createdAt,
            updatedAt: deal.updatedAt,
          };
        }),
      };
    });

    const riskQueue = deals
      .filter(
        (deal) =>
          deal.stage !== "won" &&
          deal.stage !== "lost" &&
          new Date(deal.updatedAt).getTime() <
            Date.now() - 7 * 24 * 60 * 60 * 1000,
      )
      .slice(0, 4)
      .map((deal) => ({
        id: deal.id,
        name: deal.leadName || deal.name || "Unnamed Deal",
        value: this.formatMoney(deal.value),
        reason: "Stale for 7+ days",
        status: Number(deal.value || 0) >= 500000 ? "High" : "Medium",
        time: this.formatTimeAgo(deal.updatedAt || deal.createdAt),
      }));

    const forecast = {
      range: forecastPeriod.range,
      rangeLabel: forecastPeriod.label,

      forecastedRevenue: this.formatMoney(
        forecastSummary.currentPeriodValue || 0,
      ),
      forecastedRevenueTrend: forecastRevenueTrend,

      forecastedClosings: Number(forecastSummary.currentPeriodClosings || 0),
      forecastedClosingsTrend: forecastClosingsTrend,

      pipelineVelocity: totalDeals
        ? `${Math.max(1, totalDeals / 10).toFixed(2)}x`
        : "0x",
      pipelineVelocityTrend: forecastVelocityTrend,

      closeConfidence: `${aiCloseScore}%`,
      closeConfidenceTrend: confidenceTrend,

      description: `AI predicts ${this.formatMoney(
        forecastSummary.currentPeriodValue || 0,
      )} in revenue with ${aiCloseScore}% confidence for ${forecastPeriod.label.toLowerCase()} based on current pipeline health, deal velocity, and engagement signals.`,
    };

    // These are configuration/health checks, not inferred from the presence
    // of deals. Until real job status is connected, never claim they are active.

    const aiMetrics = {
      confidence: {
        label: "AI Confidence",
        value: `${aiCloseScore}%`,
        badge:
          aiCloseScore >= 80 ? "High" : aiCloseScore >= 50 ? "Medium" : "Low",
        badgeClass:
          aiCloseScore >= 80
            ? "ai-metric-pill-green"
            : aiCloseScore >= 50
              ? "ai-metric-pill-blue"
              : "ai-metric-pill-red",
        chart: [
          { v: Math.max(0, aiCloseScore - 12) },
          { v: Math.max(0, aiCloseScore - 7) },
          { v: Math.max(0, aiCloseScore - 3) },
          { v: aiCloseScore },
        ],
      },

      revenueAtRisk: {
        label: "Revenue At Risk",
        value: this.formatMoney(statsSummary.revenueAtRisk || 0),
        badge:
          Number(statsSummary.revenueAtRisk || 0) > 0
            ? "Needs Review"
            : "Healthy",
        badgeClass:
          Number(statsSummary.revenueAtRisk || 0) > 0
            ? "ai-metric-pill-red"
            : "ai-metric-pill-green",
        chart: [
          { v: 0 },
          { v: Number(statsSummary.revenueAtRisk || 0) * 0.35 },
          { v: Number(statsSummary.revenueAtRisk || 0) * 0.7 },
          { v: Number(statsSummary.revenueAtRisk || 0) },
        ],
      },

      expectedClosings: {
        label: "Expected Closings",
        value: this.formatMoney(forecastSummary.currentPeriodValue || 0),
        badge: forecastPeriod.label,
        badgeClass: "ai-metric-pill-blue",
        chart: [
          { v: 0 },
          { v: Number(forecastSummary.currentPeriodValue || 0) * 0.4 },
          { v: Number(forecastSummary.currentPeriodValue || 0) * 0.75 },
          { v: Number(forecastSummary.currentPeriodValue || 0) },
        ],
      },
    };
    return {
      stats,
      columns,
      riskQueue,
      forecast,
      automationHealth,
      operationalMetrics,
      stagePerformance,
      aiMetrics,
      summary: {
        totalDeals,
        wonDeals,
        lostDeals,
        openDeals,
        activeNegotiations,
        stuckDeals,
        pipelineValue: Number(statsSummary.pipelineValue || 0),
        openValue: Number(statsSummary.openValue || 0),
        wonValue: Number(statsSummary.wonValue || 0),
        revenueAtRisk: Number(statsSummary.revenueAtRisk || 0),
        averageDeal: Number(statsSummary.averageDeal || 0),
        conversionRate,
        aiCloseScore,
        trends: {
          dealsTrend,
          pipelineTrend,
          wonTrend,
          riskTrend,
          forecastRevenueTrend,
          forecastClosingsTrend,
          forecastVelocityTrend,
          confidenceTrend,
        },
      },
    };
  }

  async createDeal(dto: CreateDealDto, userId: string, teamId?: string | null) {
    if (!teamId) {
      throw new ForbiddenException("Team is required to create deals");
    }

    const workspace = await resolveWorkspaceContext(this.db, teamId, userId, false);
    if (dto.leadId) {
      const { rows } = await this.db.query(`SELECT 1 FROM leads WHERE id=$1 AND team_id=$2 AND workspace_instance_id=$3`, [dto.leadId, teamId, workspace]);
      if (!rows.length) throw new ForbiddenException("Lead not in active workspace");
    }
    await assertWorkspaceAssignee(this.db, teamId, workspace, dto.assignedTo || userId, userId);
    const stage = dto.stage || "new";

    const { rows } = await this.db.query(
      `
      INSERT INTO deals (
        workspace_instance_id,
        team_id,
        name,
        value,
        stage,
        position,
        lead_id,
        notes,
        created_by,
        assigned_to,
        created_at,
        updated_at
      )
      VALUES (
        $9,
        $1,
        $2,
        $3,
        $4,
        COALESCE(
          (
            SELECT MAX(position) + 1
            FROM deals
            WHERE team_id = $1 AND stage = $4 AND workspace_instance_id=$9
          ),
          0
        ),
        $5,
        $6,
        $7,
        $8,
        NOW(),
        NOW()
      )
      RETURNING
        id,
        team_id AS "teamId",
        name,
        value,
        stage,
        position,
        lead_id AS "leadId",
        notes,
        created_by AS "createdBy",
        assigned_to AS "assignedTo",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      `,
      [
        teamId,
        dto.name,
        dto.value || 0,
        stage,
        dto.leadId || null,
        dto.notes || null,
        userId,
        dto.assignedTo || userId,
        workspace,
      ],
    );

    await this.createEvent({
      eventType: "deal.created",
      entityId: rows[0].id,
      userId,
      teamId,
      metadata: {
        title: "Deal created",
        sub: rows[0].name,
        stage,
        value: rows[0].value,
      },
    });

    return rows[0];
  }

  async updateDeal(
    id: string,
    dto: UpdateDealDto,
    userId: string,
    teamId?: string | null,
  ) {
    const deal = await this.findDealForUser(id, userId, teamId);

    const updates: string[] = [];
    const values: any[] = [];
    let index = 1;

    if (dto.name !== undefined) {
      updates.push(`name = $${index++}`);
      values.push(dto.name);
    }

    if (dto.value !== undefined) {
      updates.push(`value = $${index++}`);
      values.push(dto.value);
    }

    if (dto.stage !== undefined) {
      updates.push(`stage = $${index++}`);
      values.push(dto.stage);
    }

    if (dto.notes !== undefined) {
      updates.push(`notes = $${index++}`);
      values.push(dto.notes || null);
    }

    if (dto.assignedTo !== undefined) {
      if (dto.assignedTo) await assertWorkspaceAssignee(this.db, deal.teamId, deal.workspaceInstanceId, dto.assignedTo, userId);
      updates.push(`assigned_to = $${index++}`);
      values.push(dto.assignedTo || null);
    }

    if (!updates.length) return deal;

    updates.push(`updated_at = NOW()`);
    values.push(id, deal.teamId, deal.workspaceInstanceId);

    const { rows } = await this.db.query(
      `
      UPDATE deals
      SET ${updates.join(", ")}
      WHERE id = $${index} AND team_id IS NOT DISTINCT FROM $${index+1} AND workspace_instance_id IS NOT DISTINCT FROM $${index+2}
      RETURNING
        id,
        team_id AS "teamId",
        name,
        value,
        stage,
        position,
        lead_id AS "leadId",
        notes,
        created_by AS "createdBy",
        assigned_to AS "assignedTo",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      `,
      values,
    );

    if (!rows.length) throw new NotFoundException("Deal not found");
    await this.createEvent({
      eventType: "deal.updated",
      entityId: id,
      userId,
      teamId: rows[0].teamId,
      metadata: {
        title: "Deal updated",
        sub: rows[0].name,
      },
    });

    return rows[0];
  }

  async moveDeal(
    id: string,
    dto: MoveDealDto,
    userId: string,
    teamId?: string | null,
  ) {
    const deal = await this.findDealForUser(id, userId, teamId);
    const oldStage = deal.stage;

    const position =
      dto.position !== undefined
        ? dto.position
        : await this.getNextPosition(deal.teamId, dto.stage, deal.workspaceInstanceId);

    const { rows } = await this.db.query(
      `
      UPDATE deals
      SET
        stage = $1,
        position = $2,
        updated_at = NOW()
      WHERE id = $3 AND team_id IS NOT DISTINCT FROM $4 AND workspace_instance_id IS NOT DISTINCT FROM $5
      RETURNING
        id,
        team_id AS "teamId",
        name,
        value,
        stage,
        position,
        lead_id AS "leadId",
        notes,
        created_by AS "createdBy",
        assigned_to AS "assignedTo",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      `,
      [dto.stage, position, id, deal.teamId, deal.workspaceInstanceId],
    );

    if (!rows.length) throw new NotFoundException("Deal not found");
    await this.createEvent({
      eventType: "deal.stage_changed",
      entityId: id,
      userId,
      teamId: rows[0].teamId,
      metadata: {
        title: "Deal moved",
        sub: `Moved from ${oldStage} to ${dto.stage}`,
        oldStage,
        newStage: dto.stage,
      },
    });

    return rows[0];
  }

  async deleteDeal(id: string, userId: string, teamId?: string | null) {
    const deal = await this.findDealForUser(id, userId, teamId);

    await this.db.query(`DELETE FROM deals WHERE id = $1 AND team_id IS NOT DISTINCT FROM $2 AND workspace_instance_id IS NOT DISTINCT FROM $3`, [id, deal.teamId, deal.workspaceInstanceId]);

    await this.createEvent({
      eventType: "deal.deleted",
      workspaceInstanceId: deal.workspaceInstanceId,
      entityId: id,
      userId,
      teamId: deal.teamId,
      metadata: {
        title: "Deal deleted",
        sub: deal.name,
      },
    });

    return { message: "Deal deleted successfully" };
  }

  async getDealEvents(
    id: string,
    userId: string,
    teamId?: string | null,
    limit = 5,
    offset = 0,
  ) {
    const deal = await this.findDealForUser(id, userId, teamId);

    const safeLimit = Math.min(Math.max(Number(limit) || 5, 1), 20);
    const safeOffset = Math.max(Number(offset) || 0, 0);

    const { rows } = await this.db.query(
      `
    SELECT
      id,
      event_type AS "eventType",
      entity_type AS "entityType",
      entity_id AS "entityId",
      user_id AS "userId",
      team_id AS "teamId",
      COALESCE(metadata, '{}'::jsonb) AS metadata,
      created_at AS "createdAt"
    FROM events
    WHERE entity_type = 'deal'
      AND entity_id = $1 AND team_id IS NOT DISTINCT FROM $4::uuid AND workspace_instance_id IS NOT DISTINCT FROM $5::uuid
    ORDER BY created_at DESC
    LIMIT $2 OFFSET $3
    `,
      [deal.id, safeLimit, safeOffset, deal.teamId, deal.workspaceInstanceId],
    );

    const { rows: countRows } = await this.db.query(
      `
    SELECT COUNT(*)::int AS total
    FROM events
    WHERE entity_type = 'deal'
      AND entity_id = $1 AND team_id IS NOT DISTINCT FROM $2::uuid AND workspace_instance_id IS NOT DISTINCT FROM $3::uuid
    `,
      [deal.id, deal.teamId, deal.workspaceInstanceId],
    );

    const total = Number(countRows[0]?.total || 0);

    return {
      deal,
      events: rows.map((event) => ({
        ...event,
        timeAgo: this.formatTimeAgo(event.createdAt),
      })),
      pagination: {
        limit: safeLimit,
        offset: safeOffset,
        total,
        hasMore: safeOffset + rows.length < total,
      },
    };
  }

  private async findDealForUser(
    id: string,
    userId: string,
    teamId?: string | null,
  ) {
    const scope = await this.getScope(userId, teamId);
    const { rows } = await this.db.query(
      `
      SELECT
        id,
        workspace_instance_id AS "workspaceInstanceId",
        team_id AS "teamId",
        name,
        value,
        stage,
        position,
        lead_id AS "leadId",
        notes,
        created_by AS "createdBy",
        assigned_to AS "assignedTo",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM deals d
      WHERE ${scope.where} AND d.id = $${scope.params.length + 1}
      LIMIT 1
      `,
      [...scope.params, id],
    );

    if (!rows.length) {
      throw new NotFoundException("Deal not found");
    }

    const deal = rows[0];

    return deal;
  }

  private async getNextPosition(teamId: string, stage: string, workspace: string | null) {
    const { rows } = await this.db.query(
      `
      SELECT COALESCE(MAX(position) + 1, 0)::int AS position
      FROM deals
      WHERE team_id IS NOT DISTINCT FROM $1 AND stage = $2 AND workspace_instance_id IS NOT DISTINCT FROM $3
      `,
      [teamId, stage, workspace],
    );

    return rows[0]?.position || 0;
  }

  private async createEvent(params: {
    eventType: string;
    entityId: string;
    userId: string;
    teamId?: string | null;
    metadata?: any;
    workspaceInstanceId?: string | null;
  }) {
    await this.db.query(
      `
      INSERT INTO events (
        event_type,
        entity_type,
        entity_id,
        user_id,
        team_id,
        metadata, workspace_instance_id
      )
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
      `,
      [
        params.eventType,
        "deal",
        params.entityId,
        params.userId,
        params.teamId || null,
        JSON.stringify(params.metadata || {}),
        params.workspaceInstanceId || null,
      ],
    );
  }

  async scoreDeal(id: string, userId: string, teamId?: string | null) {
    const deal = await this.findDealForUser(id, userId, teamId);

    const { rows: detailRows } = await this.db.query(
      `
    SELECT
      d.id,
      d.name,
      d.value,
      d.stage,
      d.notes,
      d.created_at AS "createdAt",
      d.updated_at AS "updatedAt",

      l.name AS "leadName",
      l.email AS "leadEmail",
      l.phone AS "leadPhone",
      l.status AS "leadStatus",
      l.priority AS "leadPriority",
      l.source AS "leadSource",
      l.notes AS "leadNotes",

      u.name AS "assignedName",
      u.email AS "assignedEmail"

    FROM deals d
    LEFT JOIN leads l ON l.id = d.lead_id AND l.team_id IS NOT DISTINCT FROM d.team_id AND l.workspace_instance_id IS NOT DISTINCT FROM d.workspace_instance_id
    LEFT JOIN users u ON u.id = d.assigned_to
    WHERE d.id = $1 AND d.team_id IS NOT DISTINCT FROM $2 AND d.workspace_instance_id IS NOT DISTINCT FROM $3
    LIMIT 1
    `,
      [id, deal.teamId, deal.workspaceInstanceId],
    );

    const dealDetail = detailRows[0] || deal;

    const { rows: eventRows } = await this.db.query(
      `
    SELECT
      event_type AS "eventType",
      metadata,
      created_at AS "createdAt"
    FROM events
    WHERE entity_type = 'deal'
      AND entity_id = $1 AND team_id IS NOT DISTINCT FROM $2::uuid AND workspace_instance_id IS NOT DISTINCT FROM $3::uuid
    ORDER BY created_at DESC
    LIMIT 10
    `,
      [id, deal.teamId, deal.workspaceInstanceId],
    );

    const aiContext = {
      deal: dealDetail,
      recentEvents: eventRows,
    };

    const systemPrompt = `
You are CORTEXA AI, a real estate CRM pipeline scoring assistant.

Analyze the deal and return ONLY valid JSON.

Scoring rules:
- score must be 0 to 100.
- tag must be one of: Hot, Warm, Cool, Won, Lost.
- risk must be one of: Low, Medium, High.
- nextActions must contain 2 to 4 practical actions.
- Be realistic based only on the CRM data provided.
- If data is limited, still give a useful conservative score.

Return JSON with this exact shape:
{
  "score": 84,
  "tag": "Hot",
  "risk": "Medium",
  "reason": "Short explanation",
  "nextActions": [
    {
      "title": "Schedule follow-up call",
      "impact": "high",
      "impactLabel": "High impact"
    }
  ]
}
`;

    let aiResult: any = null;

    try {
      const response = await this.openai.responses.create({
        model: "gpt-4.1-mini",
        input: [
          {
            role: "system",
            content: [
              {
                type: "input_text",
                text: systemPrompt,
              },
            ],
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: `CRM DEAL DATA:\n${JSON.stringify(aiContext)}`,
              },
            ],
          },
        ],
      });

      const raw = response.output_text || "{}";
      aiResult = JSON.parse(raw);
    } catch (err) {
      console.error("AI score deal error:", err);

      const fallbackScore =
        deal.stage === "won"
          ? 100
          : deal.stage === "lost"
            ? 22
            : deal.stage === "negotiation"
              ? 84
              : deal.stage === "proposal"
                ? 78
                : deal.stage === "qualified"
                  ? 68
                  : 58;

      aiResult = {
        score: fallbackScore,
        tag: this.getDealTag(fallbackScore, deal.stage),
        risk:
          fallbackScore >= 80 ? "Low" : fallbackScore >= 50 ? "Medium" : "High",
        reason:
          "Fallback score generated from deal stage because AI scoring failed.",
        nextActions: [
          {
            title: this.getNextAction(deal.stage),
            impact: fallbackScore >= 80 ? "high" : "medium",
            impactLabel: fallbackScore >= 80 ? "High impact" : "Medium impact",
          },
        ],
      };
    }

    const score = Math.max(0, Math.min(100, Number(aiResult.score || 0)));

    const result = {
      score,
      tag: aiResult.tag || this.getDealTag(score, deal.stage),
      risk:
        aiResult.risk ||
        (score >= 80 ? "Low" : score >= 50 ? "Medium" : "High"),
      reason: aiResult.reason || "AI score completed.",
      nextActions: Array.isArray(aiResult.nextActions)
        ? aiResult.nextActions.slice(0, 4)
        : [
            {
              title: this.getNextAction(deal.stage),
              impact: "medium",
              impactLabel: "Medium impact",
            },
          ],
    };

    await this.createEvent({
      eventType: "deal.ai_score_reviewed",
      entityId: id,
      userId,
      teamId: deal.teamId,
      workspaceInstanceId: deal.workspaceInstanceId,
      metadata: {
        title: "AI score reviewed",
        sub: `${result.tag} deal • ${result.score}% • ${result.risk} risk`,
        ...result,
      },
    });

    return {
      id,
      ...result,
      message: "AI score reviewed successfully",
    };
  }

  async analyzePipeline(userId: string, teamId?: string | null) {
    if (!teamId) {
      throw new ForbiddenException("Team is required to analyze pipeline");
    }

    const workspace = await resolveWorkspaceContext(this.db, teamId, userId, false);
    const dashboard = await this.getDashboard(userId, teamId, "month", "all", workspace);

    const aiContext = {
      summary: dashboard.summary,
      stats: dashboard.stats,
      riskQueue: dashboard.riskQueue,
      forecast: dashboard.forecast,
      columns: dashboard.columns.map((col) => ({
        id: col.id,
        title: col.title,
        count: col.count,
        amount: col.amount,
        deals: col.deals.map((deal) => ({
          id: deal.id,
          name: deal.name,
          value: deal.value,
          stage: deal.stage,
          score: deal.score,
          tag: deal.tag,
          risk: deal.risk,
          action: deal.action,
          time: deal.time,
        })),
      })),
    };

    const systemPrompt = `
You are CORTEXA AI, a CRM pipeline intelligence analyst for real estate teams.

Analyze the CRM pipeline and return ONLY valid JSON.

Return this exact shape:
{
  "headline": "Short executive summary",
  "health": "Healthy | Watch | Critical",
  "confidence": 0,
  "revenueAtRiskReason": "Short reason",
  "recommendedActions": [
    {
      "title": "Action title",
      "priority": "high | medium | low",
      "reason": "Why this matters"
    }
  ],
  "stageInsights": [
    {
      "stage": "new",
      "insight": "Short insight"
    }
  ]
}

Rules:
- confidence must be 0-100.
- recommendedActions should contain 3 to 5 actions.
- Be direct and practical.
- Use only the CRM data provided.
`;

    let result: any;

    try {
      const response = await this.openai.responses.create({
        model: "gpt-4.1-mini",
        input: [
          {
            role: "system",
            content: [{ type: "input_text", text: systemPrompt }],
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: `PIPELINE DATA:\n${JSON.stringify(aiContext)}`,
              },
            ],
          },
        ],
      });

      result = JSON.parse(response.output_text || "{}");
    } catch (err) {
      console.error("Analyze pipeline AI error:", err);

      result = {
        headline: "Pipeline analysis completed with fallback logic.",
        health: dashboard.riskQueue.length ? "Watch" : "Healthy",
        confidence: dashboard.summary.aiCloseScore || 0,
        revenueAtRiskReason: dashboard.riskQueue.length
          ? "Some deals have been stale for more than 7 days."
          : "No major risk detected.",
        recommendedActions: [
          {
            title: "Review stale deals",
            priority: dashboard.riskQueue.length ? "high" : "low",
            reason: "Stale deals can reduce close probability.",
          },
          {
            title: "Prioritize negotiation stage",
            priority: "medium",
            reason: "Negotiation deals are closest to revenue.",
          },
        ],
        stageInsights: dashboard.columns.map((col) => ({
          stage: col.id,
          insight: col.insight,
        })),
      };
    }

    if (await resolveWorkspaceContext(this.db, teamId, userId, false) !== workspace) throw new ForbiddenException("Workspace selection changed");
    await this.db.query(
      `
    INSERT INTO ai_activity (
      team_id,
      workspace_instance_id,
      action,
      outcome,
      metadata,
      created_at
    )
    VALUES ($1, $5, $2, $3, $4, NOW())
    `,
      [
        teamId,
        "pipeline_analysis",
        "success",
        JSON.stringify({
          userId,
          ...result,
        }),
        workspace,
      ],
    );

    return {
      success: true,
      ...result,
    };
  }

  async autoPrioritizeDeals(userId: string, teamId?: string | null) {
    if (!teamId) {
      throw new ForbiddenException("Team is required to prioritize deals");
    }

    const workspace = await resolveWorkspaceContext(this.db, teamId, userId, false);
    const dashboard = await this.getDashboard(userId, teamId, "month", "all", workspace);

    const deals = dashboard.columns.flatMap((col) =>
      col.deals.map((deal) => ({
        id: deal.id,
        name: deal.name,
        value: deal.value,
        stage: deal.stage,
        score: deal.score,
        tag: deal.tag,
        risk: deal.risk,
        action: deal.action,
        time: deal.time,
      })),
    );

    const systemPrompt = `
You are CORTEXA AI, a CRM deal prioritization assistant.

Return ONLY valid JSON.

Return this exact shape:
{
  "prioritizedDeals": [
    {
      "dealId": "uuid",
      "priorityRank": 1,
      "priority": "high | medium | low",
      "reason": "Short reason",
      "recommendedAction": "Next best action"
    }
  ],
  "summary": "Short summary"
}

Rules:
- Only use deal IDs from the input.
- Sort by highest business priority first.
- Consider value, stage, risk, score, and stale time.
- Return maximum 10 deals.
`;

    let result: any;

    try {
      const response = await this.openai.responses.create({
        model: "gpt-4.1-mini",
        input: [
          {
            role: "system",
            content: [{ type: "input_text", text: systemPrompt }],
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: `DEALS:\n${JSON.stringify(deals)}`,
              },
            ],
          },
        ],
      });

      result = JSON.parse(response.output_text || "{}");
    } catch (err) {
      console.error("Auto prioritize AI error:", err);

      result = {
        summary: "Fallback prioritization completed.",
        prioritizedDeals: deals
          .slice()
          .sort((a, b) => Number(b.value || 0) - Number(a.value || 0))
          .slice(0, 10)
          .map((deal, index) => ({
            dealId: deal.id,
            priorityRank: index + 1,
            priority: index < 3 ? "high" : index < 6 ? "medium" : "low",
            reason: "Prioritized by deal value and stage.",
            recommendedAction: deal.action || "Follow up",
          })),
      };
    }

    const prioritizedDeals = Array.isArray(result.prioritizedDeals)
      ? result.prioritizedDeals.filter((item: any) => item && deals.some(d => d.id === item.dealId)).slice(0, 10)
      : [];

    for (const item of prioritizedDeals) {
      if (!item.dealId) continue;
      const deal = await this.findDealForUser(item.dealId, userId, teamId);
      if (deal.workspaceInstanceId !== workspace) throw new ForbiddenException("Workspace selection changed");

      await this.createEvent({
        eventType: "deal.ai_prioritized",
        entityId: item.dealId,
        userId,
        teamId,
        workspaceInstanceId: workspace,
        metadata: {
          title: `AI priority #${item.priorityRank}`,
          sub: item.recommendedAction || item.reason || "Prioritized by AI",
          priority: item.priority,
          priorityRank: item.priorityRank,
          reason: item.reason,
          recommendedAction: item.recommendedAction,
        },
      });
    }

    if (await resolveWorkspaceContext(this.db, teamId, userId, false) !== workspace) throw new ForbiddenException("Workspace selection changed");
    await this.db.query(
      `
    INSERT INTO ai_activity (
      team_id,
      workspace_instance_id,
      action,
      outcome,
      metadata,
      created_at
    )
    VALUES ($1, $5, $2, $3, $4, NOW())
    `,
      [
        teamId,
        "pipeline_auto_prioritize",
        "success",
        JSON.stringify({
          userId,
          summary: result.summary || "Pipeline prioritized by AI.",
          prioritizedDeals,
        }),
        workspace,
      ],
    );

    return {
      success: true,
      summary: result.summary || "Pipeline prioritized by AI.",
      prioritizedDeals,
    };
  }

  async sendDealSuggestions(
    id: string,
    userId: string,
    teamId?: string | null,
  ) {
    const deal = await this.findDealForUser(id, userId, teamId);

    const { rows } = await this.db.query(
      `
    SELECT metadata
    FROM events
    WHERE entity_type = 'deal'
      AND entity_id = $1 AND team_id IS NOT DISTINCT FROM $2::uuid AND workspace_instance_id IS NOT DISTINCT FROM $3::uuid
      AND event_type = 'deal.ai_score_reviewed'
    ORDER BY created_at DESC
    LIMIT 1
    `,
      [id, deal.teamId, deal.workspaceInstanceId],
    );

    const latestAi = rows[0]?.metadata || {};
    const nextActions = Array.isArray(latestAi.nextActions)
      ? latestAi.nextActions
      : [
          {
            title: this.getNextAction(deal.stage),
            impact: "medium",
            impactLabel: "Medium impact",
          },
        ];

    await this.createEvent({
      eventType: "deal.ai_suggestions_sent",
      entityId: id,
      userId,
      teamId: deal.teamId,
      workspaceInstanceId: deal.workspaceInstanceId,
      metadata: {
        title: "AI suggestions sent",
        sub: `${nextActions.length} suggested action${nextActions.length > 1 ? "s" : ""} logged`,
        nextActions,
      },
    });

    return {
      success: true,
      message: "AI suggestions sent successfully",
      nextActions,
    };
  }

  async generateDealFollowUp(
    id: string,
    userId: string,
    teamId?: string | null,
  ) {
    const deal = await this.findDealForUser(id, userId, teamId);

    const { rows } = await this.db.query(
      `
    SELECT
      d.id,
      d.name,
      d.value,
      d.stage,
      d.notes,

      l.name AS "leadName",
      l.email AS "leadEmail",
      l.phone AS "leadPhone",
      l.status AS "leadStatus",
      l.priority AS "leadPriority",
      l.notes AS "leadNotes"

    FROM deals d
    LEFT JOIN leads l ON l.id = d.lead_id AND l.team_id IS NOT DISTINCT FROM d.team_id AND l.workspace_instance_id IS NOT DISTINCT FROM d.workspace_instance_id
    WHERE d.id = $1 AND d.team_id IS NOT DISTINCT FROM $2 AND d.workspace_instance_id IS NOT DISTINCT FROM $3
    LIMIT 1
    `,
      [id, deal.teamId, deal.workspaceInstanceId],
    );

    const context = rows[0] || deal;

    const systemPrompt = `
You are CORTEXA AI, a CRM sales assistant for real estate teams.

Generate practical follow-up content for this deal.

Return ONLY valid JSON:
{
  "emailSubject": "Subject line",
  "emailBody": "Short professional email",
  "callScript": "Short call script",
  "whatsappMessage": "Short WhatsApp message",
  "recommendedTask": "One task title",
  "reason": "Why this follow-up is recommended"
}
`;

    let result: any;

    try {
      const response = await this.openai.responses.create({
        model: "gpt-4.1-mini",
        input: [
          {
            role: "system",
            content: [{ type: "input_text", text: systemPrompt }],
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: `DEAL DATA:\n${JSON.stringify(context)}`,
              },
            ],
          },
        ],
      });

      result = JSON.parse(response.output_text || "{}");
    } catch (err) {
      console.error("Generate follow-up AI error:", err);

      result = {
        emailSubject: "Following up on your property interest",
        emailBody:
          "Hi, I wanted to follow up on your interest and see if you would like to discuss the next steps.",
        callScript:
          "Hi, this is a quick follow-up regarding your property interest. Do you have a few minutes to talk about next steps?",
        whatsappMessage:
          "Hi, just following up on your property interest. Would you like to discuss next steps?",
        recommendedTask: this.getNextAction(deal.stage),
        reason: "Fallback follow-up generated because AI response failed.",
      };
    }

    await this.createEvent({
      eventType: "deal.ai_followup_generated",
      entityId: id,
      userId,
      teamId: deal.teamId,
      workspaceInstanceId: deal.workspaceInstanceId,
      metadata: {
        title: "AI follow-up generated",
        sub: result.recommendedTask || "Follow-up content created",
        ...result,
      },
    });

    return {
      success: true,
      ...result,
    };
  }
  async getPipelineAgents(userId: string, teamId?: string | null) {
    if (!teamId) {
      return [];
    }

    const instance = await resolveWorkspaceContext(this.db, teamId, userId, false);
    const { rows } = await this.db.query(
      `
    SELECT
      u.id,
      COALESCE(u.name, u.email) AS name,
      u.email,
      COUNT(d.id)::int AS "totalDeals"
    FROM users u
    LEFT JOIN deals d
      ON d.assigned_to = u.id
      AND d.team_id = $1 AND d.workspace_instance_id=$2
    JOIN teams t ON t.id=$1
    WHERE u.is_active = true AND (t.owner_id=u.id OR (
      EXISTS (SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=u.id AND lower(m.status::text)='active')
      AND EXISTS (SELECT 1 FROM workspace_instance_members w WHERE w.team_id=t.id AND w.workspace_instance_id=$2 AND w.user_id=u.id)))
    GROUP BY u.id, u.name, u.email
    ORDER BY "totalDeals" DESC, name ASC
    `,
      [teamId, instance],
    );

    return rows;
  }
}
