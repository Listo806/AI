import { Cron, CronExpression } from '@nestjs/schedule';
import { completeExecution } from './ai-execution-completion';
import { classifySettlement, executionEventKey, settlementEvidenceSql } from './ai-execution-reconciliation';
import { createHash, randomUUID } from 'crypto';
import { withLeadAnalysisLock } from './lead-analysis-lock';
import { Injectable, Logger, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { LeadAIService, LeadContext } from '../lead-ai.service';
import { AiAssistantService } from '../../integrations/ai/ai-assistant.service';
import { AiUnitsService } from '../../ai-units/ai-units.service';
import { LeadStatus } from '../entities/lead.entity';

export type IntentLabel = 'browsing' | 'low_intent' | 'medium_intent' | 'high_intent' | 'ready_to_buy';
export type Priority = 'low' | 'medium' | 'high' | 'urgent';
export type NextActionType = 'call' | 'whatsapp' | 'email' | 'wait' | 'assign_agent';
export type Timing = 'immediate' | 'within_24h' | 'within_48h';

export interface AISummary {
  background: string;
  property_interest: string;
  engagement: string;
  key_insights: string[];
}

export interface NextAction {
  action: NextActionType;
  reason: string;
  timing: Timing;
}

export interface LeadAIAnalysis {
  score: number; // 0-100 (rule-based + AI adjustment)
  intent_label: IntentLabel;
  priority: Priority;
  ai_adjustment: number; // ±10 max
  summary: AISummary;
  next_action: NextAction;
  updated_at: Date;
}

@Injectable()
export class AILeadAnalysisService {
  private readonly inFlight = new Map<string, Promise<LeadAIAnalysis>>();
  private nextCacheCleanup = 0;
  private nextExecutionCleanup = 0;
  private readonly logger = new Logger(AILeadAnalysisService.name);

  // Rate limits (per team)
  private readonly RATE_LIMIT_PER_MIN = 20;
  private readonly RATE_LIMIT_PER_DAY = 500;
  private readonly TOKEN_LIMIT_PER_REQUEST = 2000;
  private readonly TOKEN_LIMIT_PER_DAY = 100000;

  constructor(
    private readonly db: DatabaseService,
    private readonly leadAIService: LeadAIService,
    private readonly aiAssistant: AiAssistantService,
    private readonly aiUnits: AiUnitsService,
  ) {}

  /**
   * Get or generate AI analysis for a lead
   * Only cache results generated from the authorized workspace context.
   */
  async getOrGenerateAnalysis(leadId: string, user: any): Promise<LeadAIAnalysis> {
    const lead = await this.getAuthorizedLead(leadId, user);
    const context = await this.buildLeadContext(leadId, lead);
    const fingerprint = createHash('sha256').update(JSON.stringify({ version: 1, context, buyerId: lead.buyer_id, propertyId: lead.property_id })).digest('hex');
    const key = [lead.team_id, lead.workspace_instance_id, leadId, user.id, fingerprint];
    const flightKey = JSON.stringify(key);
    let flight = this.inFlight.get(flightKey);
    if (!flight) {
      flight = this.readOrGenerate(key, leadId, lead, user, context);
      this.inFlight.set(flightKey, flight);
    }
    try {
      const result = await flight;
      const current = await this.getAuthorizedLead(leadId, user);
      if (current.team_id !== lead.team_id || current.workspace_instance_id !== lead.workspace_instance_id) throw new ForbiddenException('Workspace changed');
      return result;
    } finally {
      if (this.inFlight.get(flightKey) === flight) this.inFlight.delete(flightKey);
    }
  }

  private async readOrGenerate(key: string[], leadId: string, lead: any, user: any, context: LeadContext): Promise<LeadAIAnalysis> {
    if (Date.now() >= this.nextCacheCleanup) {
      this.nextCacheCleanup = Date.now() + 60000;
      try {
        await this.db.query(`DELETE FROM workspace_lead_ai_cache WHERE (team_id,workspace_instance_id,lead_id,user_id) IN (SELECT team_id,workspace_instance_id,lead_id,user_id FROM workspace_lead_ai_cache WHERE expires_at<=now() ORDER BY expires_at LIMIT 500) AND expires_at<=now()`);
      } catch (error) { this.logger.warn('AI cache cleanup failed', error); }
    }
    return withLeadAnalysisLock(key.slice(0, 4), async (assertLock) => {
      const freshLead = await this.getAuthorizedLead(leadId, user);
      if (freshLead.team_id !== lead.team_id || freshLead.workspace_instance_id !== lead.workspace_instance_id) throw new ForbiddenException('Workspace changed');
      const freshContext = await this.buildLeadContext(leadId, freshLead);
      const freshFingerprint = createHash('sha256').update(JSON.stringify({ version: 1, context: freshContext, buyerId: freshLead.buyer_id, propertyId: freshLead.property_id })).digest('hex');
      if (freshFingerprint !== key[4]) throw new ServiceUnavailableException('Lead context changed; retry analysis');
      const cached = await this.db.query(`SELECT analysis FROM workspace_lead_ai_cache WHERE team_id=$1 AND workspace_instance_id=$2 AND lead_id=$3 AND user_id=$4 AND fingerprint=$5 AND expires_at>now()`, key);
      let result: LeadAIAnalysis;
      if (cached.rows.length) {
        const value = cached.rows[0].analysis;
        result = { ...value, updated_at: new Date(value.updated_at) };
      } else {
        assertLock();
        result = await this.generateAnalysis(leadId, lead, user, context);
      }
      const current = await this.getAuthorizedLead(leadId, user);
      if (current.team_id !== lead.team_id || current.workspace_instance_id !== lead.workspace_instance_id) throw new ForbiddenException('Workspace changed');
      if (!cached.rows.length) {
        assertLock();
        await this.db.query(`INSERT INTO workspace_lead_ai_cache(team_id,workspace_instance_id,lead_id,user_id,fingerprint,analysis,expires_at)
          VALUES ($1,$2,$3,$4,$5,$6::jsonb,now()+interval '5 minutes')
          ON CONFLICT(team_id,workspace_instance_id,lead_id,user_id) DO UPDATE SET fingerprint=EXCLUDED.fingerprint,analysis=EXCLUDED.analysis,expires_at=EXCLUDED.expires_at`, [...key, JSON.stringify(result)]);
      }
      return result;
    });
  }

  private async generateAnalysis(leadId: string, lead: any, user: any, context: LeadContext): Promise<LeadAIAnalysis> {
    const teamId = lead.team_id;
    // Build lead context
    // Calculate rule-based score (source of truth)
    const ruleBasedScore = this.leadAIService.calculateAIScore(context);

    // Try to get AI adjustment (±10 max)
    let aiAdjustment = 0;
    try {
      // Check rate limits
      if (teamId && !(await this.checkRateLimits(teamId))) {
        this.logger.warn(`Rate limit exceeded for team ${teamId}, using rule-based score only`);
      } else {
        aiAdjustment = await this.getAIAdjustment(leadId, context, ruleBasedScore, teamId, user, lead.workspace_instance_id);
        // Clamp adjustment to ±10
        aiAdjustment = Math.max(-10, Math.min(10, aiAdjustment));
      }
    } catch (error) {
      this.logger.warn(`AI adjustment failed for lead ${leadId}, using rule-based score:`, error);
      // Continue with rule-based score only
    }

    // Final score (rule-based + AI adjustment)
    const finalScore = Math.max(0, Math.min(100, ruleBasedScore + aiAdjustment));

    // Map score to intent and priority
    const { intent_label, priority } = this.mapScoreToIntentAndPriority(finalScore);

    // Generate summary (try AI, fallback to rule-based)
    let summary: AISummary;
    try {
      if (teamId && await this.checkRateLimits(teamId)) {
        summary = await this.generateAISummary(leadId, context, teamId, user, lead.workspace_instance_id);
      } else {
        summary = this.generateRuleBasedSummary(context);
      }
    } catch (error) {
      this.logger.warn(`AI summary generation failed for lead ${leadId}, using rule-based:`, error);
      summary = this.generateRuleBasedSummary(context);
    }

    // Generate next action (try AI, fallback to rule-based)
    let nextAction: NextAction;
    try {
      if (teamId && await this.checkRateLimits(teamId)) {
        nextAction = await this.generateAINextAction(leadId, context, finalScore, teamId, user, lead.workspace_instance_id);
      } else {
        nextAction = this.generateRuleBasedNextAction(context);
      }
    } catch (error) {
      this.logger.warn(`AI next action generation failed for lead ${leadId}, using rule-based:`, error);
      nextAction = this.generateRuleBasedNextAction(context);
    }

    return {
      score: finalScore,
      intent_label,
      priority,
      ai_adjustment: aiAdjustment,
      summary,
      next_action: nextAction,
      updated_at: new Date(),
    };
  }

  /**
   * Map score to intent label and priority
   */
  private mapScoreToIntentAndPriority(score: number): { intent_label: IntentLabel; priority: Priority } {
    if (score >= 91) {
      return { intent_label: 'ready_to_buy', priority: 'urgent' };
    } else if (score >= 76) {
      return { intent_label: 'high_intent', priority: 'urgent' };
    } else if (score >= 56) {
      return { intent_label: 'medium_intent', priority: 'high' };
    } else if (score >= 31) {
      return { intent_label: 'low_intent', priority: 'medium' };
    } else {
      return { intent_label: 'browsing', priority: 'low' };
    }
  }

  /**
   * Get AI adjustment to score (±10 max)
   */
  private async getAIAdjustment(
    leadId: string,
    context: LeadContext,
    baseScore: number,
    teamId: string | null,
    user: any, workspaceId: string,
  ): Promise<number> {
    if (!this.aiAssistant['isConfigured']) {
      return 0;
    }

    // Build prompt for AI
    const prompt = this.buildAdjustmentPrompt(context, baseScore);

    try {
      const response = await this.scopedChat(user, teamId, workspaceId, {
        messages: [
          {
            role: 'system',
            content: 'You are a real estate lead scoring assistant. Analyze the lead data and suggest a score adjustment between -10 and +10. Return ONLY a JSON object with a single "adjustment" field (integer). Example: {"adjustment": 5}',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        context: { teamId: teamId || undefined },
      });

      // Parse JSON response
      const parsed = this.parseJSONResponse(response.message);
      if (parsed && typeof parsed.adjustment === 'number') {
        return Math.max(-10, Math.min(10, parsed.adjustment));
      }
    } catch (error) {
      this.logger.warn(`AI adjustment failed:`, error);
    }

    return 0; // Fallback: no adjustment
  }

  /**
   * Generate AI summary (structured JSON)
   */
  private async generateAISummary(leadId: string, context: LeadContext, teamId: string | null, user: any, workspaceId: string): Promise<AISummary> {
    if (!this.aiAssistant['isConfigured']) {
      return this.generateRuleBasedSummary(context);
    }

    const prompt = this.buildSummaryPrompt(context);

    try {
      const response = await this.scopedChat(user, teamId, workspaceId, {
        messages: [
          {
            role: 'system',
            content: 'You are a real estate lead analysis assistant. Analyze the lead and return a JSON object with: background (string), property_interest (string), engagement (string), key_insights (array of strings). Return ONLY valid JSON.',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        context: { teamId: teamId || undefined },
      });

      const parsed = this.parseJSONResponse(response.message);
      if (parsed && this.validateSummary(parsed)) {
        return parsed;
      }
    } catch (error) {
      this.logger.warn(`AI summary generation failed:`, error);
    }

    return this.generateRuleBasedSummary(context);
  }

  /**
   * Generate AI next action recommendation
   */
  private async generateAINextAction(
    leadId: string,
    context: LeadContext,
    score: number,
    teamId: string | null,
    user: any, workspaceId: string,
  ): Promise<NextAction> {
    if (!this.aiAssistant['isConfigured']) {
      return this.generateRuleBasedNextAction(context);
    }

    const prompt = this.buildNextActionPrompt(context, score);

    try {
      const response = await this.scopedChat(user, teamId, workspaceId, {
        messages: [
          {
            role: 'system',
            content: 'You are a real estate lead action recommendation assistant. Return a JSON object with: action (one of: call, whatsapp, email, wait, assign_agent), reason (string), timing (one of: immediate, within_24h, within_48h). Return ONLY valid JSON.',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        context: { teamId: teamId || undefined },
      });

      const parsed = this.parseJSONResponse(response.message);
      if (parsed && this.validateNextAction(parsed)) {
        return parsed;
      }
    } catch (error) {
      this.logger.warn(`AI next action generation failed:`, error);
    }

    return this.generateRuleBasedNextAction(context);
  }

  /**
   * Generate rule-based summary (fallback)
   */
  private generateRuleBasedSummary(context: LeadContext): AISummary {
    const daysSinceCreation = Math.floor(
      (Date.now() - new Date(context.createdAt).getTime()) / (1000 * 60 * 60 * 24),
    );
    const lastContactedAt = context.lastContactedAt
      ? Math.floor((Date.now() - new Date(context.lastContactedAt).getTime()) / (1000 * 60 * 60 * 24))
      : null;

    return {
      background: `Lead created ${daysSinceCreation} day${daysSinceCreation !== 1 ? 's' : ''} ago${context.source ? ` via ${context.source}` : ''}. ${context.phone ? 'Has phone number.' : ''} ${context.email ? 'Has email.' : ''}`,
      property_interest: context.propertyPrice
        ? `Interested in property valued at $${context.propertyPrice.toLocaleString()}`
        : 'Property interest not specified',
      engagement: lastContactedAt === null
        ? 'Not yet contacted'
        : `Last contacted ${lastContactedAt} day${lastContactedAt !== 1 ? 's' : ''} ago`,
      key_insights: this.leadAIService.generateReasonBullets(context, this.leadAIService.calculateAIScore(context)),
    };
  }

  /**
   * Generate rule-based next action (fallback)
   */
  private generateRuleBasedNextAction(context: LeadContext): NextAction {
    const recommendation = this.leadAIService.recommendAction(context, context.lastContactedAt || null);

    // Map recommendation action to NextActionType
    let action: NextActionType = 'wait';
    if (recommendation.action === 'CALL') {
      action = 'call';
    } else if (recommendation.action === 'WHATSAPP') {
      action = 'whatsapp';
    } else if (recommendation.action === 'EMAIL') {
      action = 'email';
    } else if (recommendation.action === 'FOLLOW_UP') {
      action = 'wait';
    }

    // Determine timing
    let timing: Timing = 'within_48h';
    if (recommendation.followUpRecommended) {
      timing = 'immediate';
    } else if (context.lastContactedAt) {
      const hoursSinceContact = (Date.now() - new Date(context.lastContactedAt).getTime()) / (1000 * 60 * 60);
      if (hoursSinceContact > 48) {
        timing = 'immediate';
      } else if (hoursSinceContact > 24) {
        timing = 'within_24h';
      }
    } else {
      timing = 'immediate';
    }

    return {
      action,
      reason: recommendation.reason,
      timing,
    };
  }

  /**
   * Build lead context from lead data and integrations
   */
  private async buildLeadContext(leadId: string, lead: any): Promise<LeadContext> {
    // Get property data
    let propertyPrice: number | null = null;
    let propertyType: string | null = null;
    if (lead.property_id) {
      const propertyResult = await this.db.query(
        `SELECT price, type FROM properties WHERE id = $1 AND team_id=$2 AND workspace_instance_id=$3`,
        [lead.property_id, lead.team_id, lead.workspace_instance_id],
      );
      if (propertyResult.rows.length > 0) {
        propertyPrice = propertyResult.rows[0].price ? parseFloat(propertyResult.rows[0].price.toString()) : null;
        propertyType = propertyResult.rows[0].type;
      }
    }

    // Get engagement count (Milestone 1 buyer_events) only when lead has buyer_id
    let engagementCount = 0;
    if (lead.buyer_id) {
      const engagementResult = await this.db.query(
        `SELECT COUNT(*) as count FROM buyer_events b JOIN properties p ON p.id=b.property_id WHERE b.buyer_id=$1 AND p.team_id=$2 AND p.workspace_instance_id=$3`,
        [lead.buyer_id, lead.team_id, lead.workspace_instance_id],
      );
      engagementCount = engagementResult.rows[0]?.count ? parseInt(String(engagementResult.rows[0].count), 10) : 0;
    }

    return {
      status: lead.status as LeadStatus,
      createdAt: lead.created_at,
      updatedAt: lead.updated_at,
      lastContactedAt: lead.last_contacted_at,
      lastActivityAt: lead.last_activity_at,
      lastActionType: lead.last_action_type,
      lastActionAt: lead.last_action_at,
      propertyPrice,
      propertyType,
      phone: lead.phone,
      email: lead.email,
      source: lead.source,
      engagementCount,
    };
  }

  /**
   * Build prompt for AI score adjustment
   */
  private buildAdjustmentPrompt(context: LeadContext, baseScore: number): string {
    return `Analyze this real estate lead and suggest a score adjustment (-10 to +10):

Lead Context:
- Status: ${context.status}
- Created: ${new Date(context.createdAt).toLocaleDateString()}
- Last Contacted: ${context.lastContactedAt ? new Date(context.lastContactedAt).toLocaleDateString() : 'Never'}
- Has Phone: ${!!context.phone}
- Has Email: ${!!context.email}
- Source: ${context.source || 'Unknown'}
- Property Price: ${context.propertyPrice ? `$${context.propertyPrice.toLocaleString()}` : 'Not specified'}
- Engagement Count: ${context.engagementCount || 0}

Current Rule-Based Score: ${baseScore}

Suggest an adjustment (-10 to +10) based on factors not captured by rules (e.g., source quality, timing signals, buyer behavior patterns). Return JSON: {"adjustment": <number>}`;
  }

  /**
   * Build prompt for AI summary
   */
  private buildSummaryPrompt(context: LeadContext): string {
    return `Analyze this real estate lead and provide a structured summary:

Lead Data:
- Status: ${context.status}
- Created: ${new Date(context.createdAt).toLocaleDateString()}
- Last Contacted: ${context.lastContactedAt ? new Date(context.lastContactedAt).toLocaleDateString() : 'Never'}
- Phone: ${context.phone || 'Not provided'}
- Email: ${context.email || 'Not provided'}
- Source: ${context.source || 'Unknown'}
- Property Price: ${context.propertyPrice ? `$${context.propertyPrice.toLocaleString()}` : 'Not specified'}
- Property Type: ${context.propertyType || 'Not specified'}
- Engagement: ${context.engagementCount || 0} interactions

Return JSON with: background (string), property_interest (string), engagement (string), key_insights (array of 2-4 strings)`;
  }

  /**
   * Build prompt for AI next action
   */
  private buildNextActionPrompt(context: LeadContext, score: number): string {
    return `Recommend the next action for this real estate lead:

Lead Score: ${score}
Status: ${context.status}
Last Contacted: ${context.lastContactedAt ? new Date(context.lastContactedAt).toLocaleDateString() : 'Never'}
Has Phone: ${!!context.phone}
Has Email: ${!!context.email}
Source: ${context.source || 'Unknown'}

Return JSON with: action (call/whatsapp/email/wait/assign_agent), reason (string), timing (immediate/within_24h/within_48h)`;
  }

  /**
   * Parse JSON response from AI (with retry on failure)
   */
  private parseJSONResponse(message: string): any | null {
    try {
      // Try to extract JSON from markdown code blocks
      const jsonMatch = message.match(/```json\s*([\s\S]*?)\s*```/) || message.match(/```\s*([\s\S]*?)\s*```/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[1]);
      }
      // Try direct JSON parse
      return JSON.parse(message);
    } catch (error) {
      this.logger.warn(`Failed to parse AI JSON response:`, error);
      return null;
    }
  }

  /**
   * Validate summary structure
   */
  private validateSummary(obj: any): obj is AISummary {
    return (
      obj &&
      typeof obj.background === 'string' &&
      typeof obj.property_interest === 'string' &&
      typeof obj.engagement === 'string' &&
      Array.isArray(obj.key_insights) &&
      obj.key_insights.every((item: any) => typeof item === 'string')
    );
  }

  /**
   * Validate next action structure
   */
  private validateNextAction(obj: any): obj is NextAction {
    return (
      obj &&
      ['call', 'whatsapp', 'email', 'wait', 'assign_agent'].includes(obj.action) &&
      typeof obj.reason === 'string' &&
      ['immediate', 'within_24h', 'within_48h'].includes(obj.timing)
    );
  }

  /** Local engagement estimate; never reads global buyer scores. */
  async getScopedBuyerIntent(lead: any): Promise<number | null> {
    if (!lead.buyer_id || !lead.team_id || !lead.workspace_instance_id) return null;
    const { rows } = await this.db.query(`SELECT b.event_type,b.created_at FROM buyer_events b
      JOIN properties p ON p.id=b.property_id
      WHERE b.buyer_id=$1 AND p.team_id=$2 AND p.workspace_instance_id=$3
      AND b.created_at IS NOT NULL AND b.created_at<=now()
      ORDER BY b.created_at ASC,b.id ASC`, [lead.buyer_id,lead.team_id,lead.workspace_instance_id]);
    const weights: Record<string,number> = {property_search:2,filters_applied:3,listing_view:4,favorite_added:5,favorite_removed:-2,saved_search:8,revisit:6,contacted:25};
    let score = 0;
    let previous: number | null = null;
    for (const row of rows) {
      if (!Object.prototype.hasOwnProperty.call(weights,row.event_type)) continue;
      const at = new Date(row.created_at).getTime();
      if (!Number.isFinite(at)) continue;
      if (previous !== null) score *= Math.pow(0.95,Math.max(0,at-previous)/86400000);
      score = Math.max(0,Math.min(100,score+weights[row.event_type]));
      previous = at;
    }
    return previous === null ? null : Math.round(score*Math.pow(0.95,Math.max(0,Date.now()-previous)/86400000)*100)/100;
  }

  /** Public for MessageDraftService and other consumers. */
  async canUseAI(teamId: string): Promise<boolean> {
    return this.checkRateLimits(teamId);
  }

  /** Record AI usage for rate limiting. Public for MessageDraftService. */
  async recordAIUsage(teamId: string | null, tokensUsed: number): Promise<void> {
    if (teamId) await this.recordRateLimitUsage(teamId, tokensUsed);
  }

  private tokenCountFromUsage(usage: any): number {
    if (!usage) return 0;
    if (typeof usage.total_tokens === 'number') return usage.total_tokens;
    const in_ = typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : 0;
    const out = typeof usage.completion_tokens === 'number' ? usage.completion_tokens : 0;
    return in_ + out;
  }

  /**
   * Check rate limits for team.
   * Per-minute: current window request_count.
   * Per-day: sum of request_count over last 24h.
   */
  private async checkRateLimits(teamId: string): Promise<boolean> {
    const now = new Date();
    const windowStart = new Date(now.getTime() - (now.getTime() % 60000));
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    // Per-minute: current window's request_count
    const minRow = await this.db.query(
      `SELECT request_count FROM ai_rate_limits
       WHERE team_id = $1 AND window_start = $2`,
      [teamId, windowStart],
    );
    const minuteRequests = minRow.rows[0]?.request_count ?? 0;
    if (minuteRequests >= this.RATE_LIMIT_PER_MIN) {
      return false;
    }

    // Per-day: sum over last 24h
    const dayCount = await this.db.query(
      `SELECT COALESCE(SUM(request_count), 0)::int as total FROM ai_rate_limits
       WHERE team_id = $1 AND window_start >= $2`,
      [teamId, oneDayAgo],
    );
    const totalRequests = parseInt(String(dayCount.rows[0]?.total ?? 0), 10);
    if (totalRequests >= this.RATE_LIMIT_PER_DAY) {
      return false;
    }

    return true;
  }

  /**
   * Record rate limit usage
   */
  async recordRateLimitUsage(teamId: string | null, tokensUsed: number): Promise<void> {
    if (!teamId) {
      return;
    }

    const now = new Date();
    const windowStart = new Date(now.getTime() - (now.getTime() % 60000)); // Round to minute

    await this.db.query(
      `INSERT INTO ai_rate_limits (team_id, request_count, token_count, window_start, updated_at)
       VALUES ($1, 1, $2, $3, NOW())
       ON CONFLICT (team_id, window_start)
       DO UPDATE SET 
         request_count = ai_rate_limits.request_count + 1,
         token_count = ai_rate_limits.token_count + $2,
         updated_at = NOW()`,
      [teamId, tokensUsed, windowStart],
    );
  }

  /**
   * Resolve the selected workspace before reading any lead data.
   */
  async getAuthorizedLead(leadId: string, user: any): Promise<any> {
    const scope = await this.aiUnits.getWorkspaceAiEntitlement(user);
    const { rows } = await this.db.query(`SELECT * FROM leads WHERE id=$1 AND team_id=$2 AND workspace_instance_id=$3`, [leadId, scope.teamId, scope.workspaceInstanceId]);
    if (!rows.length) throw new NotFoundException('Lead not found');
    return rows[0];
  }

  // Request-driven, bounded maintenance. Ambiguous provider outcomes are retained for review.
  private async maintainExecutions(): Promise<void> {
    if (Date.now() < this.nextExecutionCleanup) return;
    this.nextExecutionCleanup = Date.now() + 60000;
    try {
      await this.db.query(`WITH stale AS (SELECT execution_id FROM workspace_ai_execution_ledger WHERE status='processing' AND updated_at<now()-interval '15 minutes' ORDER BY updated_at LIMIT 500 FOR UPDATE SKIP LOCKED) UPDATE workspace_ai_execution_ledger e SET status='failed',failure_reason='processing_timeout',updated_at=now() FROM stale WHERE e.execution_id=stale.execution_id AND e.status='processing'`);
      await this.db.query(`WITH expired AS (SELECT execution_id FROM workspace_ai_execution_ledger WHERE status='completed' AND updated_at<now()-interval '7 days' ORDER BY updated_at LIMIT 500 FOR UPDATE SKIP LOCKED) DELETE FROM workspace_ai_execution_ledger e USING expired WHERE e.execution_id=expired.execution_id AND e.status='completed'`);
    } catch (error) { this.logger.warn('AI execution maintenance failed', error); }
  }

  private reconciliationRunning = false;

  @Cron(CronExpression.EVERY_5_MINUTES)
  async reconcileExecutions(): Promise<void> {
    if (this.reconciliationRunning) return;
    this.reconciliationRunning = true;
    try {
      await this.maintainExecutions();
      const candidates = await this.db.query(`SELECT execution_id FROM workspace_ai_execution_ledger
        WHERE status='response_ready' AND updated_at<now()-interval '5 minutes'
        AND (last_reconciled_at IS NULL OR last_reconciled_at<now()-interval '30 minutes')
        ORDER BY last_reconciled_at NULLS FIRST, updated_at LIMIT 100`);
      for (const candidate of candidates.rows) {
        const client = await this.db.getClient();
        try {
          await client.query('BEGIN');
          const execution = (await client.query(`SELECT * FROM workspace_ai_execution_ledger
            WHERE execution_id=$1 AND status='response_ready' AND updated_at<now()-interval '5 minutes'
            AND (last_reconciled_at IS NULL OR last_reconciled_at<now()-interval '30 minutes') FOR UPDATE SKIP LOCKED`, [candidate.execution_id])).rows[0];
          if (execution) {
            const eventKey = executionEventKey(execution.workspace_instance_id, execution.user_id, execution.execution_id);
            const evidence = (await client.query(settlementEvidenceSql, [execution.team_id, execution.workspace_instance_id, execution.user_id, eventKey])).rows[0];
            if (!evidence) throw new Error('Settlement evidence unavailable');
            const state = classifySettlement(execution.unlimited, Number(evidence.usage_count), Number(evidence.charge_count), Number(evidence.receipt_count));
            if (state === 'recorded' && execution.response) {
              await completeExecution(client, execution.execution_id, execution.team_id, this.tokenCountFromUsage(execution.response.usage));
            } else {
              await client.query(`UPDATE workspace_ai_execution_ledger SET last_reconciled_at=now(),reconciliation_state=$2 WHERE execution_id=$1`, [execution.execution_id, execution.response ? state : 'response_missing']);
            }
          }
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          this.logger.warn('Scheduled AI reconciliation failed for an execution');
        } finally { client.release(); }
      }
      const report = await this.db.query(`SELECT status, reconciliation_state, count(*)::int AS count FROM workspace_ai_execution_ledger WHERE status='failed' OR (status='response_ready' AND updated_at<now()-interval '5 minutes') GROUP BY status,reconciliation_state`);
      if (report.rows.length) this.logger.warn(`AI execution review summary: ${JSON.stringify(report.rows)}`);
    } catch (error) { this.logger.warn('Scheduled AI reconciliation failed'); }
    finally { this.reconciliationRunning = false; }
  }

  async scopedChat(user: any, teamId: string | null, workspaceId: string, request: Parameters<AiAssistantService['chat']>[0]) {
    if (!teamId) throw new ForbiddenException('Workspace required');
    const scope = await this.aiUnits.getWorkspaceAiEntitlement(user);
    if (scope.teamId !== teamId || scope.workspaceInstanceId !== workspaceId) throw new ForbiddenException('Workspace changed');
    const hash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const key = [teamId, workspaceId, user.id, hash];
    await this.maintainExecutions();
    const existing = await this.db.query(`SELECT status FROM workspace_ai_execution_ledger WHERE team_id=$1 AND workspace_instance_id=$2 AND user_id=$3 AND request_hash=$4 AND (status<>'completed' OR updated_at>=now()-interval '5 minutes')`, key);
    if (!existing.rows.length) {
      if (!(await this.checkRateLimits(teamId))) throw new ForbiddenException('AI rate limit exceeded');
      const gated = await this.aiUnits.guardWorkspaceUser(user, 'writing');
      if (gated.teamId !== teamId || gated.workspaceInstanceId !== workspaceId || gated.unlimited !== scope.unlimited) throw new ForbiddenException('Workspace changed');
    }
    const executionId = randomUUID();
    const claim = existing.rows.length ? { rows: [] } : await this.db.query(`INSERT INTO workspace_ai_execution_ledger(team_id,workspace_instance_id,user_id,request_hash,execution_id,status,unlimited)
      VALUES($1,$2,$3,$4,$5,'processing',$6)
      ON CONFLICT(team_id,workspace_instance_id,user_id,request_hash) DO UPDATE SET execution_id=EXCLUDED.execution_id,status='processing',unlimited=EXCLUDED.unlimited,response=NULL,failure_reason=NULL,last_reconciled_at=NULL,reconciliation_state=NULL,updated_at=now()
      WHERE workspace_ai_execution_ledger.status='completed' AND workspace_ai_execution_ledger.updated_at<now()-interval '5 minutes'
      RETURNING execution_id`, [...key, executionId, scope.unlimited]);
    if (claim.rows.length) {
      try {
        const response = await this.aiAssistant.chat(request, undefined, 'lead-analysis');
        const saved = await this.db.query(`UPDATE workspace_ai_execution_ledger SET status='response_ready',response=$2::jsonb,updated_at=now() WHERE execution_id=$1 AND status='processing' RETURNING execution_id`, [executionId, JSON.stringify(response)]);
        if (!saved.rows.length) throw new ServiceUnavailableException('AI execution expired; review required');
      } catch (error) {
        // Provider outcome may be ambiguous: never automatically replay it.
        await this.db.query(`UPDATE workspace_ai_execution_ledger SET status='failed',failure_reason='provider_outcome_unknown',updated_at=now() WHERE execution_id=$1 AND status='processing'`, [executionId]);
        throw error;
      }
    }
    const { rows } = await this.db.query(`SELECT execution_id,status,unlimited,response FROM workspace_ai_execution_ledger WHERE team_id=$1 AND workspace_instance_id=$2 AND user_id=$3 AND request_hash=$4`, key);
    const execution = rows[0];
    if (!execution || !['response_ready','completed'].includes(execution.status) || !execution.response) throw new ServiceUnavailableException('AI execution pending or requires review');
    if (execution.unlimited !== scope.unlimited) throw new ServiceUnavailableException('AI execution entitlement changed; review required');
    if (execution.status === 'response_ready') {
      const current = await this.aiUnits.getWorkspaceAiEntitlement(user);
      if (current.teamId !== teamId || current.workspaceInstanceId !== workspaceId || current.unlimited !== execution.unlimited) throw new ForbiddenException('Workspace changed');
      const eventKey = executionEventKey(workspaceId, user.id, execution.execution_id);
      const evidence = await this.db.query(settlementEvidenceSql, [teamId, workspaceId, user.id, eventKey]);
      const row = evidence.rows[0];
      if (!row) throw new ServiceUnavailableException('AI settlement evidence unavailable');
      const state = classifySettlement(execution.unlimited, Number(row.usage_count), Number(row.charge_count), Number(row.receipt_count));
      if (state === 'conflict') {
        this.logger.warn('AI execution settlement conflict; manual review required');
        throw new ServiceUnavailableException('AI settlement requires review');
      }
      // A previous charge may have committed before the execution status did.
      if (state === 'missing') {
        await this.aiUnits.settleWorkspaceUser(user, 'writing', scope, `lead-ai:${execution.execution_id}`);
        const verified = (await this.db.query(settlementEvidenceSql, [teamId, workspaceId, user.id, eventKey])).rows[0];
        if (!verified || classifySettlement(execution.unlimited, Number(verified.usage_count), Number(verified.charge_count), Number(verified.receipt_count)) !== 'recorded') throw new ServiceUnavailableException('AI settlement requires review');
      }
      // Count rate usage and complete the execution in one transaction.
      const client = await this.db.getClient();
      try {
        await client.query('BEGIN');
        await completeExecution(client, execution.execution_id, teamId, this.tokenCountFromUsage(execution.response.usage));
        await client.query('COMMIT');
      } catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
    }
    const current = await this.aiUnits.getWorkspaceAiEntitlement(user);
    if (current.teamId !== teamId || current.workspaceInstanceId !== workspaceId || current.unlimited !== execution.unlimited) throw new ForbiddenException('Workspace changed');
    return execution.response as Awaited<ReturnType<AiAssistantService['chat']>>;
  }
}
