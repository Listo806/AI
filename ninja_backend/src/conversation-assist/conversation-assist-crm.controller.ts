import { AiUnitsService } from '../ai-units/ai-units.service';
import { DatabaseService } from '../database/database.service';
import { Body, Controller, Post, UseGuards, ForbiddenException, ConflictException } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PaymentGuard } from '../auth/guards/payment.guard';
import { VaRestrictionGuard } from '../auth/guards/va-restriction.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AiFeaturesGuard } from '../subscriptions/guards/ai-features.guard';
import { FeatureAccessGuard } from '../plans/feature-access.guard';
import { RequireFeature } from '../plans/require-feature.decorator';
import { ConversationAssistEngineService } from './conversation-assist-engine.service';
import { ConversationAssistTurnDto } from './dto/conversation-assist-turn.dto';
import { createHash } from 'crypto';
import { scopedAssistSession } from './conversation-assist-scope';
import { SiteAssistState } from '../site-assist/site-assist.types';

@Controller('integrations/ai')
@UseGuards(JwtAuthGuard, VaRestrictionGuard, PaymentGuard)
export class ConversationAssistCrmController {
  constructor(private readonly engine: ConversationAssistEngineService, private readonly aiUnits: AiUnitsService, private readonly db: DatabaseService) {}

  /**
   * Workspace CRM sessions use server-held state and history. Legacy accounts retain client-held state.
   */
  @Post('assist-turn')
  @UseGuards(AiFeaturesGuard, FeatureAccessGuard)
  @RequireFeature('advancedAiAgent')
  async assistTurn(@Body() dto: ConversationAssistTurnDto, @CurrentUser() user: { id: string; teamId?: string }) {
    const teamId = user.teamId || (user as any).team_id;
    const instances = teamId ? await this.db.query('SELECT 1 FROM workspace_entitlements WHERE team_id=$1 LIMIT 1',[teamId]) : null;
    const scope = instances?.rows.length ? await this.aiUnits.getWorkspaceAiEntitlement(user) : null;
    const sessionId = scope ? scopedAssistSession(scope, user.id, dto.sessionId) : `crm:${user.id}`;
    const turnHash = createHash('sha256').update(JSON.stringify([dto.locale,dto.message || "",dto.actionId || ""])).digest('hex');
    let turnId = "";
    let callIndex = 0;
    let settlementError: unknown;
    const assertScope = async () => {
      if (!scope) return;
      const current = await this.aiUnits.getWorkspaceAiEntitlement(user);
      if (current.teamId !== scope.teamId || current.workspaceInstanceId !== scope.workspaceInstanceId || current.unlimited !== scope.unlimited) throw new ForbiddenException('Workspace changed');
    };
    const key = scope ? [scope.teamId, scope.workspaceInstanceId, user.id, sessionId] : null;
    let state = dto.state as unknown as SiteAssistState;
    let history = dto.priorMessages || [];
    let revision: string | undefined;
    let claimed = false;
    if (key) {
      await assertScope();
      await this.db.query(`INSERT INTO workspace_conversation_assist_sessions(team_id,workspace_instance_id,user_id,session_id)
        VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, key);
      const result = await this.db.query(`SELECT state,history,revision FROM workspace_conversation_assist_sessions
        WHERE team_id=$1 AND workspace_instance_id=$2 AND user_id=$3 AND session_id=$4`, key);
      const stored = result.rows[0];
      if (!stored) throw new ConflictException('Conversation session unavailable');
      state = stored.state;
      history = stored.history;
      revision = stored.revision;
      // Deduplicate identical turns briefly without changing the client API.
      const previous = await this.db.query(`SELECT turn_id,status,response FROM workspace_conversation_assist_turns
        WHERE team_id=$1 AND workspace_instance_id=$2 AND user_id=$3 AND session_id=$4 AND request_hash=$5
        AND (status='processing' OR updated_at>now()-interval '2 minutes') ORDER BY updated_at DESC LIMIT 1`, [...key,turnHash]);
      if (previous.rows[0]) {
        await assertScope();
        if (previous.rows[0].status === 'completed') return previous.rows[0].response;
        throw new ConflictException('Conversation turn pending or requires review');
      }
      const gate = await this.aiUnits.guardWorkspaceUser(user,'conversation_assist');
      if (gate.teamId !== scope!.teamId || gate.workspaceInstanceId !== scope!.workspaceInstanceId || gate.unlimited !== scope!.unlimited) throw new ForbiddenException('Workspace changed');
      const claim = await this.db.query(`INSERT INTO workspace_conversation_assist_turns(team_id,workspace_instance_id,user_id,session_id,revision,request_hash)
        SELECT $1,$2,$3,$4,$5,$6 WHERE EXISTS (SELECT 1 FROM workspace_conversation_assist_sessions WHERE team_id=$1 AND workspace_instance_id=$2 AND user_id=$3 AND session_id=$4 AND revision=$5)
        ON CONFLICT DO NOTHING RETURNING turn_id`, [...key,revision,turnHash]);
      if (!claim.rows.length) throw new ConflictException('Conversation turn already claimed');
      turnId = claim.rows[0].turn_id;
      claimed = true;
    }
    try {
    const { newState, response } = await this.engine.processTurn({
      sessionId,
      locale: dto.locale,
      state,
      message: dto.message,
      actionId: dto.actionId,
      priorMessages: history,
      onAiSuccess: scope ? async () => {
        try { if (settlementError) throw settlementError; await assertScope(); await this.aiUnits.settleWorkspaceUser(user,'conversation_assist',scope, `${turnId}:${++callIndex}`); }
        catch (error) { settlementError = error; }
      } : undefined,
    });
    if (settlementError) throw settlementError;
    await assertScope();
    const payload = {success:true,data:{state:newState,sessionId:response.sessionId,type:response.type,text:response.text,buttons:response.buttons,links:response.links}};
    if (key) {
      const userLine = [dto.actionId ? `[action:${dto.actionId}]` : '', dto.message?.trim() || ''].filter(Boolean).join(' ');
      const nextHistory = [...history, ...(userLine ? [{role: 'user', body: userLine}] : []), {role: 'assistant', body: response.text.slice(0, 8000)}].slice(-40);
      const client = await this.db.getClient();
      try {
      await client.query('BEGIN');
      const saved = await client.query(`UPDATE workspace_conversation_assist_sessions SET state=$5::jsonb,history=$6::jsonb,revision=revision+1,updated_at=now()
        WHERE team_id=$1 AND workspace_instance_id=$2 AND user_id=$3 AND session_id=$4 AND revision=$7 RETURNING revision`,
        [...key, JSON.stringify(newState), JSON.stringify(nextHistory), revision]);
      if (!saved.rows.length) throw new ConflictException('Conversation changed; reload before continuing');
      const done = await client.query(`UPDATE workspace_conversation_assist_turns SET status='completed',response=$2::jsonb,updated_at=now() WHERE turn_id=$1 AND status='processing' RETURNING turn_id`,[turnId,JSON.stringify(payload)]);
      if (!done.rows.length) throw new ConflictException('Conversation turn changed');
      await client.query('COMMIT');
      } catch(error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
      await assertScope();
    }
    return payload;
    } catch(error) {
      if (claimed) await this.db.query(`UPDATE workspace_conversation_assist_turns SET status='review_required',updated_at=now() WHERE turn_id=$1 AND status='processing'`,[turnId]);
      throw error;
    }
  }
}
