import { Controller, Get, Post, Body, Param, Query, Req, Res, HttpCode, HttpStatus, UseGuards, NotFoundException, ForbiddenException } from '@nestjs/common';
import twilio from 'twilio';
import { ConfigService } from '../config/config.service';
import { AgentWhatsAppConnectionService } from './agent-whatsapp-connection.service';
import { Request, Response } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiExcludeEndpoint, ApiBearerAuth, ApiBody, ApiParam } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PaymentGuard } from '../auth/guards/payment.guard';
import { CrmAccessGuard } from '../subscriptions/guards/crm-access.guard';
import { FeatureAccessGuard } from '../plans/feature-access.guard';
import { RequireFeature } from '../plans/require-feature.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { TwilioWhatsAppService } from './twilio-whatsapp.service';
import { SendWhatsAppDto } from './dto/send-whatsapp.dto';
import { WhatsAppInboundService } from './whatsapp-inbound.service';
import { ConversationsService } from './conversations.service';
import { LeadMessagesService } from './lead-messages.service';
import { WhatsAppCardsService } from './whatsapp-cards.service';
import { WhatsAppActionsService } from './whatsapp-actions.service';
import { IntentEventsService } from './intent-events.service';
import { TwilioMediaService } from './twilio-media.service';
import { WhatsAppBroadcastService } from './whatsapp-broadcast.service';

@ApiTags('whatsapp')
@Controller('whatsapp')
export class WhatsAppController {
  constructor(
    private readonly whatsapp: TwilioWhatsAppService,
    private readonly inboundHandler: WhatsAppInboundService,
    private readonly conversations: ConversationsService,
    private readonly leadMessages: LeadMessagesService,
    private readonly cards: WhatsAppCardsService,
    private readonly actions: WhatsAppActionsService,
    private readonly intents: IntentEventsService,
    private readonly twilioMedia: TwilioMediaService,
    private readonly broadcast: WhatsAppBroadcastService,
    private readonly config: ConfigService,
    private readonly agentConnections: AgentWhatsAppConnectionService,
  ) {}

  private async verifyWebhook(req: Request, payload: Record<string, string>, inbound: boolean): Promise<void> {
    const base = this.config.get('BACKEND_URL') || this.config.get('RENDER_EXTERNAL_URL');
    const signature = req.get('X-Twilio-Signature');
    const token = await this.agentConnections.webhookToken(payload.AccountSid, inbound ? payload.To : payload.From);
    if (!base || !signature || !token || !(twilio as any).validateRequest(token, signature, base.replace(/\/$/, '') + req.originalUrl, payload)) {
      throw new ForbiddenException('Invalid WhatsApp webhook signature');
    }
  }

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  async webhook(@Req() req: Request, @Res() res: Response) {
    const payload = (req.body || {}) as Record<string, string>;
    await this.verifyWebhook(req, payload, true);
    const twiml = await this.inboundHandler.handleInbound(payload);
    res.set('Content-Type', 'text/xml');
    return res.send(twiml);
  }

  @Post('inbound')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  async inbound(@Req() req: Request, @Res() res: Response) {
    const payload = (req.body || {}) as Record<string, string>;
    await this.verifyWebhook(req, payload, true);
    const twiml = await this.inboundHandler.handleInbound(payload);
    res.set('Content-Type', 'text/xml');
    return res.send(twiml);
  }

  @Post('status-callback')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  async statusCallback(@Req() req: Request, @Res() res: Response) {
    const payload = (req.body || {}) as Record<string, string>;
    await this.verifyWebhook(req, payload, false);
    const messageSid = payload.MessageSid;
    const messageStatus = payload.MessageStatus;
    if (messageSid) await this.whatsapp.handleStatusCallback(messageSid, messageStatus || '');
    return res.status(200).end();
  }

  @Get('webview-resolve')
  @ApiOperation({ summary: 'Resolve webview token (public); returns type and entityId for redirect' })
  @ApiResponse({ status: 200, description: 'Token valid' })
  @ApiResponse({ status: 404, description: 'Token invalid or expired' })
  async webviewResolve(@Query('t') t: string) {
    const payload = await this.cards.verifyWebViewToken(t || '');
    if (!payload) throw new NotFoundException('Invalid or expired link');
    return payload;
  }

  @Post('send')
  @UseGuards(JwtAuthGuard, CrmAccessGuard, PaymentGuard)
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send WhatsApp message to a lead' })
  @ApiBody({ type: SendWhatsAppDto })
  @ApiResponse({ status: 200, description: 'Message sent' })
  @ApiResponse({ status: 400, description: 'Bad request' })
  @ApiResponse({ status: 403, description: 'CRM access required' })
  async send(@Body() dto: SendWhatsAppDto, @CurrentUser() user: any) {
    const result = await this.whatsapp.sendForLead(
      { leadId: dto.leadId, message: dto.message, senderType: dto.senderType },
      user.id,
      user.teamId,
    );
    return { success: true, data: result };
  }

  @Get('conversations')
  @UseGuards(JwtAuthGuard, CrmAccessGuard, PaymentGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'List WhatsApp conversations for team' })
  @ApiResponse({ status: 200, description: 'List of conversations' })
  async listConversations(@Req() req: Request, @CurrentUser() user: any) {
    const status = (req.query.status as string) || undefined;
    const ownership = (req.query.ownership as string) || undefined;
    const list = await this.conversations.listForTeam(user.teamId, user.id, {
      status: status as any,
      ownership: ownership as any,
    });
    return { data: list };
  }

  @Get('conversations/:id/messages')
  @UseGuards(JwtAuthGuard, CrmAccessGuard, PaymentGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Get messages for a conversation' })
  @ApiParam({ name: 'id', description: 'Conversation ID' })
  @ApiResponse({ status: 200, description: 'Messages' })
  @ApiResponse({ status: 404, description: 'Conversation not found' })
  async getConversationMessages(@Param('id') id: string, @CurrentUser() user: any) {
    try {
      await this.conversations.assertTeamAccess(id, user.teamId, user.id);
    } catch {
      throw new NotFoundException('Conversation not found');
    }
    const messages = await this.leadMessages.findByConversation(id);
    return { data: messages };
  }

  @Get('messages/:messageId/audio')
  @UseGuards(JwtAuthGuard, CrmAccessGuard, PaymentGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Stream original voice message audio (for owner playback)' })
  @ApiParam({ name: 'messageId', description: 'Lead message ID (must be message_type=audio)' })
  @ApiResponse({ status: 200, description: 'Audio file' })
  @ApiResponse({ status: 404, description: 'Message not found or not a voice message' })
  async getMessageAudio(
    @Param('messageId') messageId: string,
    @Res({ passthrough: false }) res: Response,
    @CurrentUser() user: any,
  ) {
    const message = await this.leadMessages.findById(messageId);
    if (!message || message.message_type !== 'audio') {
      throw new NotFoundException('Message not found or not a voice message');
    }
    const mediaUrl = message.media_url ?? (message.metadata && typeof message.metadata === 'object' && 'MediaUrl0' in message.metadata
      ? (message.metadata as { MediaUrl0?: string }).MediaUrl0
      : null);
    if (!mediaUrl) {
      throw new NotFoundException('Original voice media not available');
    }
    if (message.conversation_id) {
      try {
        await this.conversations.assertTeamAccess(message.conversation_id, user.teamId, user.id);
      } catch {
        throw new NotFoundException('Conversation not found');
      }
    } else {
      throw new NotFoundException('Message has no conversation');
    }
    const buffer = await this.twilioMedia.downloadMedia(mediaUrl);
    const contentType = (message.meta && typeof message.meta === 'object' && 'media_content_type' in message.meta)
      ? (message.meta as { media_content_type?: string }).media_content_type || 'audio/ogg'
      : 'audio/ogg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(buffer);
  }

  @Post('conversations/:id/send')
  @UseGuards(JwtAuthGuard, CrmAccessGuard, PaymentGuard)
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Agent sends message; sets ownership to human' })
  @ApiParam({ name: 'id', description: 'Conversation ID' })
  @ApiBody({ schema: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] } })
  @ApiResponse({ status: 200, description: 'Message sent' })
  @ApiResponse({ status: 404, description: 'Conversation not found' })
  async sendConversationMessage(@Param('id') id: string, @Body() body: { message: string }, @CurrentUser() user: any) {
    let conv;
    try {
      conv = await this.conversations.assertTeamAccess(id, user.teamId, user.id);
    } catch {
      throw new NotFoundException('Conversation not found');
    }
    await this.conversations.updateOwnership(id, 'human');
    await this.conversations.advanceStage(id, 'escalated');
    const result = await this.whatsapp.sendForLead(
      { leadId: conv.lead_id, message: body.message, senderType: 'agent', conversationId: id },
      user.id,
      user.teamId,
    );
    return { success: true, data: result };
  }

  @Post('conversations/:id/toggle-ai')
  @UseGuards(JwtAuthGuard, CrmAccessGuard, PaymentGuard)
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Enable or disable AI for conversation' })
  @ApiParam({ name: 'id', description: 'Conversation ID' })
  @ApiBody({ schema: { type: 'object', properties: { aiEnabled: { type: 'boolean' } }, required: ['aiEnabled'] } })
  @ApiResponse({ status: 200, description: 'Updated' })
  @ApiResponse({ status: 404, description: 'Conversation not found' })
  async toggleAi(@Param('id') id: string, @Body() body: { aiEnabled: boolean }, @CurrentUser() user: any) {
    let conv;
    try {
      conv = await this.conversations.assertTeamAccess(id, user.teamId, user.id);
    } catch {
      throw new NotFoundException('Conversation not found');
    }
    await this.conversations.setAiEnabled(id, body.aiEnabled);
    if (body.aiEnabled === false) {
      await this.conversations.advanceStage(id, 'escalated');
    } else {
      // Hand back to AI so the lead gets AI replies again
      await this.conversations.updateOwnership(id, 'ai');
      // Record a "handed back to AI" intent so routing no longer escalates on the previous agent_request
      await this.intents.createIfAllowed({
        conversationId: id,
        leadId: conv.lead_id,
        detectedFrom: 'button',
        intentType: 'general',
        confidence: 1,
      });
    }
    return { success: true, aiEnabled: body.aiEnabled };
  }

  @Post('send/property-card')
  @UseGuards(JwtAuthGuard, CrmAccessGuard, PaymentGuard)
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send structured property card to conversation' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        conversationId: { type: 'string', format: 'uuid' },
        propertyId: { type: 'string', format: 'uuid' },
        senderType: { type: 'string', enum: ['platform', 'agent'] },
      },
      required: ['conversationId', 'propertyId'],
    },
  })
  @ApiResponse({ status: 200, description: 'Card sent' })
  @ApiResponse({ status: 404, description: 'Conversation or property not found' })
  async sendPropertyCard(
    @Body() body: { conversationId: string; propertyId: string; senderType?: 'platform' | 'agent' },
    @CurrentUser() user: any,
  ) {
    const senderType = body.senderType ?? 'agent';
    const result = await this.cards.sendPropertyCard(
      body.conversationId,
      body.propertyId,
      senderType,
      user.id,
      user.teamId,
    );
    return { success: true, data: result };
  }

  @Post('action')
  @UseGuards(JwtAuthGuard, CrmAccessGuard, PaymentGuard)
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Receive button click payload; log and apply side effects' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        conversationId: { type: 'string', format: 'uuid' },
        leadId: { type: 'string', format: 'uuid' },
        actionType: { type: 'string' },
        payload: { type: 'object' },
      },
      required: ['actionType'],
    },
  })
  @ApiResponse({ status: 200, description: 'Action logged' })
  async handleAction(
    @Body() body: { conversationId?: string; leadId?: string; actionType: string; payload?: Record<string, unknown> },
    @CurrentUser() user: any,
  ) {
    if (!body.conversationId) throw new NotFoundException('Conversation required');
    const conv = await this.conversations.assertTeamAccess(body.conversationId, user.teamId, user.id);
    if (body.leadId && body.leadId !== conv.lead_id) throw new NotFoundException('Lead not found');
    body.leadId = conv.lead_id;
    await this.actions.handleAction({
      conversationId: body.conversationId,
      leadId: body.leadId,
      actionType: body.actionType,
      payload: body.payload,
    });
    return { success: true };
  }

  @Get('conversations/:id/intents')
  @UseGuards(JwtAuthGuard, CrmAccessGuard, PaymentGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'List intent events for a conversation' })
  @ApiParam({ name: 'id', description: 'Conversation ID' })
  async listIntents(@Param('id') id: string, @CurrentUser() user: any) {
    try {
      await this.conversations.assertTeamAccess(id, user.teamId, user.id);
    } catch {
      throw new NotFoundException('Conversation not found');
    }
    const data = await this.intents.listForConversation(id);
    return { data };
  }

  @Post('broadcast')
  @UseGuards(JwtAuthGuard, CrmAccessGuard, PaymentGuard, FeatureAccessGuard)
  @RequireFeature('emailSmsMarketing')
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send WhatsApp template broadcast to eligible conversations (AI-owned, not escalated)' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        contentSid: { type: 'string', description: 'Twilio Content Template SID (HX...)' },
        templateName: { type: 'string', description: 'Logical name for audit log' },
        contentVariables: { type: 'object', additionalProperties: { type: 'string' }, description: 'Template variables' },
        stages: { type: 'array', items: { type: 'string' }, description: 'Conversation stages (default: new, qualified)' },
        city: { type: 'string', description: 'Filter by lead city' },
        intent: { type: 'array', items: { type: 'string' }, description: 'Filter by latest intent (buy, rent, etc.)' },
        source: { type: 'string', description: 'Campaign/source label for audit' },
        delayMs: { type: 'number', description: 'Delay between sends (default 500)' },
      },
      required: ['contentSid', 'templateName'],
    },
  })
  @ApiResponse({ status: 200, description: 'Broadcast result (sent, failed, errors)' })
  async sendBroadcast(
    @Body() body: {
      contentSid: string;
      templateName: string;
      contentVariables?: string | Record<string, string>;
      stages?: string[];
      city?: string;
      intent?: string[];
      source?: string;
      delayMs?: number;
    },
    @CurrentUser() user: any,
  ) {
    const result = await this.broadcast.sendBroadcast({
      contentSid: body.contentSid,
      templateName: body.templateName,
      contentVariables: body.contentVariables,
      stages: body.stages,
      city: body.city,
      intent: body.intent,
      teamId: user.teamId,
      userId: user.id,
      source: body.source,
      delayMs: body.delayMs,
    });
    return { success: true, ...result };
  }
}
