import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { WhatsAppQrOutboundService } from './whatsapp-qr-outbound.service';
import { AiAssistantService, ChatMessage } from '../integrations/ai/ai-assistant.service';
import { AiUnitsService } from '../ai-units/ai-units.service';
import { assertWorkspaceAssignee } from '../workspaces/workspace-context';
import { normalizeToE164 } from './utils/phone-normalize.util';
import { UsageService } from '../plans/usage.service';

const CONTEXT_MESSAGE_LIMIT = 30;
const WHATSAPP_SYSTEM_PROMPT = `You are a helpful real estate assistant replying over WhatsApp. Be concise, friendly, and professional. Answer in the same language the lead uses when possible.`;

/**
 * AI reply for QR channel. Uses AiAssistantService with conversation history from whatsapp_qr_messages.
 */
@Injectable()
export class WhatsAppQrAiReplyService {
  private readonly logger = new Logger(WhatsAppQrAiReplyService.name);

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => WhatsAppQrOutboundService))
    private readonly outbound: WhatsAppQrOutboundService,
    private readonly aiAssistant: AiAssistantService,
    private readonly usage: UsageService,
    private readonly aiUnits: AiUnitsService,
  ) {}

  /**
   * Build chat payload from whatsapp_qr_messages. Inbound/lead -> user; outbound -> assistant.
   */
  private messagesToChatPayload(rows: { direction: string; sender_type: string; body: string | null }[]): ChatMessage[] {
    const out: ChatMessage[] = [{ role: 'system', content: WHATSAPP_SYSTEM_PROMPT }];
    for (const m of rows) {
      const content = (m.body || '').trim();
      if (!content) continue;
      const role = m.direction === 'inbound' || m.sender_type === 'lead' ? 'user' : 'assistant';
      out.push({ role, content });
    }
    return out;
  }

  /**
   * Load conversation context, call AI, and send reply via outbound.
   * Uses team-level ai_auto_reply_enabled (AI Auto-Reply page), not per-conversation flag.
   */
  async replyIfEnabled(
    qrConversationId: string,
    leadId: string,
    contactPhoneE164: string,
  ): Promise<void> {
    const { rows } = await this.db.query(
      `SELECT c.id, c.session_id, c.user_id, c.team_id, c.contact_phone, c.owner_type, c.lead_id
       FROM whatsapp_qr_conversations c JOIN whatsapp_qr_sessions s ON s.id=c.session_id AND s.user_id=c.user_id WHERE c.id = $1 AND c.lead_id=$2 AND c.status='open'`,
      [qrConversationId, leadId],
    );
    if (!rows.length || rows[0].owner_type === 'human') return;

    const conv = rows[0];
    if (!normalizeToE164(contactPhoneE164) || normalizeToE164(contactPhoneE164) !== normalizeToE164(conv.contact_phone)) return;
    // Use session owner's team (same as AI Auto-Reply page) so "turn on" there applies here
    const { rows: teamRows } = await this.db.query(
      `SELECT t.id AS team_id, t.ai_auto_reply_enabled FROM users u
       INNER JOIN teams t ON t.id = u.team_id
       WHERE u.id = $1`,
      [conv.user_id],
    );
    if (teamRows.length && teamRows[0].ai_auto_reply_enabled === false) return;

    // Limited AI: on the Free plan the AI stops responding once the monthly AI
    // conversation cap is reached. The lead and its messages are still captured,
    // and a human can reply — we simply do not generate an automatic AI reply.
    // Paid/legacy accounts are never capped (aiConversationAllowed returns true).
    const resolvedTeamId = teamRows[0]?.team_id || conv.team_id;
    if (!resolvedTeamId || conv.team_id !== resolvedTeamId) return;
    const scope = await this.aiUnits.resolveLeadAiScope(resolvedTeamId, leadId);
    if (scope.workspaceInstanceId) await assertWorkspaceAssignee(this.db, resolvedTeamId, scope.workspaceInstanceId, conv.user_id, conv.user_id);
    if (!scope.unlimited && !(await this.usage.aiConversationAllowed(resolvedTeamId))) {
      this.logger.log(
        `QR AI reply skipped: Free monthly AI conversation limit reached (team ${resolvedTeamId})`,
      );
      return;
    }

    const history = (await this.db.query(`SELECT id,direction,sender_type,body FROM whatsapp_qr_messages
      WHERE conversation_id=$1 AND session_id=$2 AND team_id=$3 AND lead_id=$4 AND contact_phone=$5
      ORDER BY created_at DESC,id DESC LIMIT $6`, [conv.id,conv.session_id,resolvedTeamId,leadId,conv.contact_phone,CONTEXT_MESSAGE_LIMIT])).rows.reverse();
    const messages = this.messagesToChatPayload(history);
    if (messages.length <= 1) {
      this.logger.debug(`replyIfEnabled: no user messages in conversation ${qrConversationId}`);
      return;
    }

    const AI_REPLY_MS = 8000;
    let text: string;
    let generated = false;
    try {
      const chatPromise = this.aiAssistant.chat({ messages }, undefined, 'whatsapp-qr-auto-reply');
      const timeoutPromise = new Promise<never>((_, rej) =>
        setTimeout(() => rej(new Error('AI reply timeout')), AI_REPLY_MS),
      );
      const { message } = await Promise.race([chatPromise, timeoutPromise]);
      generated = Boolean((message || '').trim());
      text = (message || '').trim() || 'Thanks for your message. How can I help you today?';
    } catch (err: any) {
      if (err?.message === 'AI reply timeout') {
        this.logger.warn(`AI reply timeout (${AI_REPLY_MS}ms) conversation ${qrConversationId}`);
      }
      else
        this.logger.warn(`AI reply failed for conversation ${qrConversationId}: ${err?.message}`);
      text =
        err?.message === 'AI reply timeout'
          ? 'Thanks for your message. Our team will reply shortly.'
          : 'Thanks for your message. An agent will continue the conversation shortly.';
    }

    const current = await this.aiUnits.resolveLeadAiScope(resolvedTeamId, leadId);
    if (current.workspaceInstanceId !== scope.workspaceInstanceId || current.unlimited !== scope.unlimited) return;
    if (current.workspaceInstanceId) await assertWorkspaceAssignee(this.db,resolvedTeamId,current.workspaceInstanceId,conv.user_id,conv.user_id);
    const stillOpen = await this.db.query(`SELECT 1 FROM whatsapp_qr_conversations WHERE id=$1 AND lead_id=$2 AND team_id=$3 AND session_id=$4 AND user_id=$5 AND contact_phone=$6 AND owner_type='ai' AND status='open'`,[conv.id,leadId,resolvedTeamId,conv.session_id,conv.user_id,conv.contact_phone]);
    if (!stillOpen.rows.length) return;
    const sent = await this.outbound.sendAiText({
      userId: conv.user_id,
      sessionId: conv.session_id,
      conversationId: conv.id,
      leadId,
      teamId: conv.team_id,
      contactPhone: contactPhoneE164,
      text,
    });
    if (generated && scope.unlimited && sent?.id) {
      try {
        await this.db.query(`INSERT INTO workspace_ai_usage_events(team_id,workspace_instance_id,user_id,action,event_key) VALUES($1,$2,NULL,'whatsapp_qr_reply',$3) ON CONFLICT (team_id,workspace_instance_id,action,event_key) WHERE event_key IS NOT NULL DO NOTHING`,[resolvedTeamId,scope.workspaceInstanceId,String(sent.id)]);
      } catch (err) { this.logger.warn('QR AI usage recording failed'); }
    }
  }
}
