import { resolveWorkspaceContext } from '../workspaces/workspace-context';
import { Injectable, Logger } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { normalizeToE164 } from "./utils/phone-normalize.util";
import { parseWaMessage } from "./utils/message-parser.util";
import { WhatsAppQrConversationService } from "./whatsapp-qr-conversation.service";
import { WhatsAppQrMessageService } from "./whatsapp-qr-message.service";
import { WhatsAppQrIntentService } from "./whatsapp-qr-intent.service";
import { WhatsAppQrRoutingService } from "./whatsapp-qr-routing.service";
import { WhatsAppQrAiReplyService } from "./whatsapp-qr-ai-reply.service";
import { WhatsAppQrRealtimeService } from "./whatsapp-qr-realtime.service";
import { NotificationsService } from "../notifications/notifications.service";

/**
 * Baileys messages.upsert → normalize → lead find/create → QR conversation → message row
 * → intent → routing → AI reply when reply_ai (outbound wired in ai-reply service).
 * Spec: parity with WhatsAppInboundService; isolated QR tables.
 */
@Injectable()
export class WhatsAppQrInboundService {
  private readonly logger = new Logger(WhatsAppQrInboundService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly conversations: WhatsAppQrConversationService,
    private readonly messages: WhatsAppQrMessageService,
    private readonly intents: WhatsAppQrIntentService,
    private readonly routing: WhatsAppQrRoutingService,
    private readonly aiReply: WhatsAppQrAiReplyService,
    private readonly realtime: WhatsAppQrRealtimeService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Process upsert batch for one connected user (session owner).
   */
  async handleUpsert(
    userId: string,
    sessionId: string,
    baileysMessages: any[],
    type: string,
  ): Promise<void> {
    // notify = new messages; append = sometimes used for live — process both
    if (type !== "notify" && type !== "append") return;
    for (const msg of baileysMessages) {
      try {
        await this.handleOneMessage(userId, sessionId, msg);
      } catch (e: any) {
        this.logger.warn(`QR inbound handle error: ${e?.message}`);
      }
    }
  }

  private extractPropertyIdFromMessage(
    text: string | null | undefined,
  ): string | null {
    const match = String(text || "").match(/\[pid:([0-9a-fA-F-]{36})\]/);
    return match?.[1] || null;
  }

  private cleanPropertyTags(text: string | null | undefined): string {
    return String(text || "")
      .replace(/\[flow:property\]/gi, "")
      .replace(/\[pid:[0-9a-fA-F-]{36}\]/gi, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  private resolveInboundPhoneJid(msg: any): string | null {
    const candidates = [
      msg?.key?.remoteJidAlt,
      msg?.key?.participantAlt,
      msg?.senderPn,
      msg?.key?.senderPn,
      msg?.message?.senderPn,
      msg?.message?.extendedTextMessage?.contextInfo?.participant,
      msg?.message?.messageContextInfo?.participant,
    ];
    const remoteJid = String(msg?.key?.remoteJid || "").trim();
    if (remoteJid && !/@lid$/i.test(remoteJid)) {
      candidates.push(remoteJid);
    }
    for (const candidate of candidates) {
      const normalized = normalizeToE164(candidate);

      if (normalized) {
        return normalized;
      }
    }
    return null;
  }

  private prepareMessageForParsing(msg: any, contactPhone: string): any {
    const phoneDigits = contactPhone.replace(/\D/g, "");
    return {
      ...msg,
      key: {
        ...(msg?.key || {}),
        remoteJid: `${phoneDigits}@s.whatsapp.net`,
      },
    };
  }

  private async handleOneMessage(
    userId: string,
    sessionId: string,
    msg: any,
  ): Promise<void> {
    const { rows: sessions } = await this.db.query(`SELECT u.team_id, s.team_id AS session_team_id, s.workspace_instance_id FROM whatsapp_qr_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND s.user_id=$2 AND s.status='connected' AND u.is_active=true`, [sessionId,userId]);
    if (!sessions.length) return;
    const teamId = sessions[0].team_id ?? null;
    const workspaceId = teamId ? await resolveWorkspaceContext(this.db,teamId,userId,true) : null;
    if ((sessions[0].session_team_id ?? null) !== teamId || (sessions[0].workspace_instance_id ?? null) !== workspaceId) {
      this.logger.warn('QR inbound blocked: session scope mismatch');
      return;
    }
    const originalRemoteJid = String(msg?.key?.remoteJid || "").trim();

    const resolvedContactPhone = this.resolveInboundPhoneJid(msg);

    if (!resolvedContactPhone) {
      this.logger.warn(
        [
          "QR inbound: cannot resolve real contact phone",
          `remoteJid=${originalRemoteJid || "empty"}`,
          `remoteJidAlt=${String(msg?.key?.remoteJidAlt || "empty")}`,
          `senderPn=${String(msg?.senderPn || msg?.key?.senderPn || "empty")}`,
        ].join(" "),
      );

      return;
    }

    const messageForParser = this.prepareMessageForParsing(
      msg,
      resolvedContactPhone,
    );

    const parsed = parseWaMessage(messageForParser, normalizeToE164);

    if (!parsed || parsed.fromMe) {
      return;
    }

    parsed.contactPhoneE164 = resolvedContactPhone;
    const crmEntity = await this.findExistingCrmEntityByPhone(
      parsed.contactPhoneE164,
      userId, teamId, workspaceId,
    );

    if (!crmEntity) {
      this.logger.debug(
        `QR inbound ignored: phone is not a CRM lead or contact: ${parsed.contactPhoneE164}`,
      );

      return;
    }
    let propertyIdFromMessage = this.extractPropertyIdFromMessage(parsed.body);
    if (propertyIdFromMessage && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(propertyIdFromMessage)) {
      const {rows} = await this.db.query(`SELECT id FROM properties WHERE id=$1 AND team_id IS NOT DISTINCT FROM $2::uuid AND workspace_instance_id IS NOT DISTINCT FROM $3::uuid AND $2::uuid IS NOT NULL`, [propertyIdFromMessage,teamId,workspaceId]);
      if (!rows.length) propertyIdFromMessage=null;
    } else propertyIdFromMessage=null;
    const cleanBody = this.cleanPropertyTags(parsed.body);
    if (propertyIdFromMessage && crmEntity.lead_id && !crmEntity.property_id) {
      await this.db.query(
        `
        UPDATE leads
        SET
          property_id = $1,
          updated_at = NOW()
        WHERE id = $2 AND team_id IS NOT DISTINCT FROM $3::uuid AND workspace_instance_id IS NOT DISTINCT FROM $4::uuid AND ($3::uuid IS NOT NULL OR created_by=$5)
        `,
        [propertyIdFromMessage, crmEntity.lead_id,teamId,workspaceId,userId],
      );

      crmEntity.property_id = propertyIdFromMessage;
    }

    const { row: conv } = await this.conversations.getOrCreate({
      sessionId,
      userId,
      teamId: crmEntity.team_id,
      leadId: crmEntity.lead_id,
      contactId: crmEntity.contact_id,
      contactPhone: parsed.contactPhoneE164,
      propertyId: crmEntity.property_id || propertyIdFromMessage || null,
    });

    const inserted = await this.messages.insertInbound({
      sessionId,
      conversationId: conv.id,
      leadId: crmEntity.lead_id,
      contactId: crmEntity.contact_id,
      teamId: crmEntity.team_id,
      contactPhone: parsed.contactPhoneE164,
      body: cleanBody || parsed.body || null,
      messageId: parsed.messageId,
      messageType: parsed.messageType,
    });

    if (!inserted) {
      return;
    }

    if (crmEntity.team_id) {
      await this.notifications.create({
        teamId: crmEntity.team_id,
        userId,
        type: "whatsapp.message_received",
        category: "message",
        title: "New WhatsApp message",
        message: cleanBody || parsed.body || "New customer message",
        url: "/dashboard/whatsapp",
        entityType: crmEntity.lead_id ? "lead" : "contact",
        entityId: crmEntity.lead_id || crmEntity.contact_id || undefined,
      });
    }

    this.realtime.emitMessage({
      userId,
      conversationId: conv.id,
      contactPhone: parsed.contactPhoneE164,
      direction: "inbound",
      senderType: "lead",
      body: cleanBody || parsed.body || null,
      messageType: parsed.messageType,
      createdAt: new Date().toISOString(),
    });

    if (crmEntity.lead_id) {
      const intent = this.intents.detectFromText(cleanBody);

      if (intent) {
        await this.intents.logIntent({
          qrConversationId: conv.id,
          leadId: crmEntity.lead_id,
          intentType: intent.intent_type,
          confidence: intent.confidence,
        });

        if (intent.intent_type === "agent_request") {
          await this.conversations.setOwnerHuman(conv.id);

          conv.owner_type = "human";
          conv.ai_enabled = false;
          if (crmEntity.team_id) {
            await this.notifications.create({
              teamId: crmEntity.team_id,
              userId,
              type: "ai.handoff",
              category: "ai",
              priority: "high",
              title: "AI agent handoff",
              message: "A WhatsApp customer requested human assistance",
              url: "/dashboard/whatsapp",
              entityType: "lead",
              entityId: crmEntity.lead_id,
            });
          }
        }
      }

      await this.db.query(
        `
        UPDATE leads
        SET
          last_contacted_at = NOW(),
          last_activity_at = NOW(),
          last_action_type = 'whatsapp',
          last_action_at = NOW(),
          updated_at = NOW()
        WHERE id = $1
        `,
        [crmEntity.lead_id],
      );

      const { action } = await this.routing.route(conv, cleanBody);

      if (action === "reply_ai") {
        await this.aiReply.replyIfEnabled(
          conv.id,
          crmEntity.lead_id,
          parsed.contactPhoneE164,
        );
      } else if (crmEntity.team_id) {
        await this.logAiActivity(
          crmEntity.team_id,
          "escalated",
          crmEntity.lead_id,
          "whatsapp_qr",
          "notify_agent",
        );
      }
    }
  }

  /**
   * Find existing lead by phone or create one. Uses sessionUserId when provided so the
   * connected user owns the lead (shows on Leads page for that owner).
   */
  private async findExistingCrmEntityByPhone(
    phone: string,
    sessionUserId: string,
    userTeamId: string | null,
    workspaceId: string | null,
  ): Promise<{
    lead_id: string | null;
    contact_id: string | null;
    team_id: string | null;
    property_id: string | null;
  } | null> {
    const normalizedPhone = normalizeToE164(phone);

    if (!normalizedPhone) {
      return null;
    }

    const { rows: leadRows } = await this.db.query(
      `
    SELECT
      l.id,
      l.team_id,
      l.property_id,
      l.contact_id
    FROM leads l
    WHERE regexp_replace(
      COALESCE(l.phone, ''),
      '[^0-9]',
      '',
      'g'
    ) = regexp_replace(
      $1,
      '[^0-9]',
      '',
      'g'
    )
    AND l.team_id IS NOT DISTINCT FROM $3::uuid AND l.workspace_instance_id IS NOT DISTINCT FROM $4::uuid AND ($3::uuid IS NOT NULL OR l.created_by=$2)
    ORDER BY
      CASE
        WHEN l.created_by = $2 THEN 0
        WHEN l.assigned_to = $2 THEN 1
        ELSE 2
      END,
      l.updated_at DESC NULLS LAST,
      l.created_at DESC
    LIMIT 1
    `,
      [normalizedPhone, sessionUserId, userTeamId, workspaceId],
    );

    const lead = leadRows[0] || null;

    const { rows: contactRows } = await this.db.query(
      `
        SELECT
          c.id,
          c.team_id,
          c.lead_id
        FROM contacts c
        WHERE regexp_replace(
          COALESCE(c.phone, ''),
          '[^0-9]',
          '',
          'g'
        ) = regexp_replace(
          $1,
          '[^0-9]',
          '',
          'g'
        )
        AND c.team_id IS NOT DISTINCT FROM $3::uuid AND c.workspace_instance_id IS NOT DISTINCT FROM $4::uuid AND ($3::uuid IS NOT NULL OR c.created_by=$2)
    ORDER BY
          CASE
            WHEN c.created_by = $2 THEN 0
            WHEN c.assigned_to = $2 THEN 1
            ELSE 2
          END,
          c.updated_at DESC NULLS LAST,
          c.created_at DESC
        LIMIT 1
        `,
      [normalizedPhone, sessionUserId, userTeamId, workspaceId],
    );

    const contact = contactRows[0] || null;

    if (!lead && !contact) {
      return null;
    }

    const leadId = lead?.id ?? contact?.lead_id ?? null;
    const contactId = lead?.contact_id ?? contact?.id ?? null;
    for (const [table,id] of [['leads',leadId],['contacts',contactId]]) {
      if (!id) continue;
      const {rows} = await this.db.query(`SELECT id FROM ${table} WHERE id=$1 AND team_id IS NOT DISTINCT FROM $2::uuid AND workspace_instance_id IS NOT DISTINCT FROM $3::uuid AND ($2::uuid IS NOT NULL OR created_by=$4)`,[id,userTeamId,workspaceId,sessionUserId]);
      if (!rows.length) return null;
    }
    return {
      lead_id: leadId,
      contact_id: contactId,
      team_id: lead?.team_id ?? contact?.team_id ?? userTeamId,
      property_id: lead?.property_id ?? null,
    };
  }

  private async logAiActivity(
    teamId: string,
    action: string,
    leadId: string,
    channel: string,
    outcome: string,
  ): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO ai_activity (team_id, action, lead_id, channel, outcome, created_at)
         VALUES ($1, $2, $3, $4, $5, NOW())`,
        [teamId, action, leadId, channel, outcome],
      );
    } catch {
      // ignore
    }
  }
}
