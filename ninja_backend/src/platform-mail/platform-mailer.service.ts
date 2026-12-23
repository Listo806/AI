import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, HttpException, HttpStatus } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import * as crypto from 'crypto';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import { ConfigService } from '../config/config.service';
import { renderTemplate, TemplateName, TemplateVars } from './templates';
import { getPlan, getSeatLimit } from '../plans/plan-config';
import { cleanGaClientId, ga4Settings, sendGa4Event } from '../common/ga4-measurement.util';

export interface SendResult {
  sent: boolean;
  status: 'sent' | 'skipped' | 'error';
  reason?: string;
  provider?: string;
  messageId?: string;
}

// Platform (transactional) email sender for lifecycle mail: welcome-on-payment
// and the scheduled abandoned-signup sequence.
//
// Delivery provider: SendGrid (platform SENDGRID_API_KEY + SENDGRID_FROM_EMAIL)
// when configured, else SMTP (SMTP_HOST/PORT/USER/PASS, EMAIL_FROM). SendGrid
// gives real delivered/open/click via its Event Webhook (mapped by a per-email
// track_token in custom_args); the SMTP path uses our own open-pixel + click
// redirect. Every send/attempt is recorded in email_log for admin tracking, and
// nothing throws to the caller.
@Injectable()
export class PlatformMailerService {
  private paidActivationHandler:
    | {
        activate: (
          client: PoolClient,
          userId: string,
        ) => Promise<{
          subscriptionId: string;
          plan: string;
          paymentStatus: 'trialing' | 'active';
          trialEnd: Date | null;
          nextBilling: Date | null;
        } | null>;
        afterCommit?: (result: any) => Promise<void>;
      }
    | null = null;

  registerPaidActivationHandler(handler: {
    activate: (
      client: PoolClient,
      userId: string,
    ) => Promise<{
      subscriptionId: string;
      plan: string;
      paymentStatus: 'trialing' | 'active';
      trialEnd: Date | null;
      nextBilling: Date | null;
    } | null>;
    afterCommit?: (result: any) => Promise<void>;
  }): void {
    this.paidActivationHandler = handler;
  }

  private readonly logger = new Logger(PlatformMailerService.name);
  private schemaReady = false;
  private schemaPromise: Promise<void> | null = null;
  private bulkSchemaReady = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService,
  ) {}

  // ---- schema (self-healing; migrations are not auto-run here) ----
  async ensureSchema(): Promise<void> {
    if (this.schemaReady) return;

    // Several mail workers/controllers can call ensureSchema() at the same time
    // during application startup. PostgreSQL's CREATE ... IF NOT EXISTS is not a
    // concurrency lock: two concurrent CREATE INDEX statements can still race in
    // pg_class and one may fail with pg_class_relname_nsp_index. Share one in-flight
    // promise per Nest service instance so only one schema bootstrap runs locally.
    if (this.schemaPromise) return this.schemaPromise;

    this.schemaPromise = this.ensureSchemaInternal();
    try {
      await this.schemaPromise;
    } finally {
      // Clear only after completion. Successful runs set schemaReady=true; failed
      // runs may be retried by a later caller.
      this.schemaPromise = null;
    }
  }

  private async ensureSchemaInternal(): Promise<void> {
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
      const userCols = [
        `preferred_language VARCHAR(5) DEFAULT 'en'`,
        `welcome_email_sent_at TIMESTAMPTZ`,
        `getting_started_email_sent_at TIMESTAMPTZ`,
        `abandoned_email_sent_at TIMESTAMPTZ`,
        `abandoned_stage SMALLINT NOT NULL DEFAULT 0`,
        `checkout_status VARCHAR(24) DEFAULT 'registered'`,
        `registered_at TIMESTAMPTZ DEFAULT NOW()`,
        `landing_page TEXT`,
        `utm_source TEXT`,
        `utm_medium TEXT`,
        `utm_campaign TEXT`,
        `utm_term TEXT`,
        `utm_content TEXT`,
        `gclid TEXT`,
        `offer_used VARCHAR(32)`,
        `billing_cycle VARCHAR(10)`,
        `plan_status VARCHAR(24) DEFAULT 'active'`,
        `paddle_customer_id TEXT`,
        `paddle_subscription_id TEXT`,
        `signup_source VARCHAR(32)`,
        `upgraded_at TIMESTAMPTZ`,
        `deleted_at TIMESTAMPTZ`,
        // Incomplete-registration recovery (Free-plan recovery email).
        `recovery_email_sent_at TIMESTAMPTZ`,
        `recovery_token TEXT`,
        `recovery_token_expires TIMESTAMPTZ`,
        `recovery_activated_at TIMESTAMPTZ`,
        `recovery_source VARCHAR(48)`,
        // Email marketing opt-out, hard-bounce suppression, and a stable
        // per-user unsubscribe token for the onboarding footer link.
        `email_opt_out BOOLEAN NOT NULL DEFAULT false`,
        `email_opt_out_at TIMESTAMPTZ`,
        `email_bounced_at TIMESTAMPTZ`,
        `email_unsub_token TEXT`,
      ];
      for (const c of userCols) {
        await this.db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ${c}`);
      }
      await this.db.query(`
        CREATE TABLE IF NOT EXISTS email_log (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID,
          to_email TEXT NOT NULL,
          template VARCHAR(64) NOT NULL,
          language VARCHAR(5) NOT NULL DEFAULT 'en',
          subject TEXT,
          status VARCHAR(16) NOT NULL DEFAULT 'sent',
          error TEXT,
          provider VARCHAR(32) NOT NULL DEFAULT 'smtp',
          track_token UUID,
          scheduled_at TIMESTAMPTZ,
          sent_at TIMESTAMPTZ,
          delivered_at TIMESTAMPTZ,
          opened_at TIMESTAMPTZ,
          clicked_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`);
      const logCols = [
        `track_token UUID`,
        `scheduled_at TIMESTAMPTZ`,
        `sent_at TIMESTAMPTZ`,
        `delivered_at TIMESTAMPTZ`,
        `opened_at TIMESTAMPTZ`,
        `clicked_at TIMESTAMPTZ`,
        // Manual (admin-triggered) single-customer sends: 'auto' vs 'manual',
        // which admin sent it, and a dedupe key for accidental double sends.
        `send_type VARCHAR(16) NOT NULL DEFAULT 'auto'`,
        `sent_by_admin_id UUID`,
        `manual_idempotency_key TEXT`,
        // Bulk campaigns: link each recipient row to its campaign + the provider
        // message id (SendGrid x-message-id) for delivery reconciliation.
        `campaign_id UUID`,
        `message_id TEXT`,
      ];
      for (const c of logCols) {
        await this.db.query(
          `ALTER TABLE email_log ADD COLUMN IF NOT EXISTS ${c}`,
        );
      }
      await this.db.query(
        `CREATE INDEX IF NOT EXISTS idx_email_log_user ON email_log(user_id)`,
      );
      await this.db.query(
        `CREATE INDEX IF NOT EXISTS idx_email_log_created ON email_log(created_at DESC)`,
      );
      await this.db.query(
        `CREATE INDEX IF NOT EXISTS idx_email_log_track ON email_log(track_token)`,
      );
      await this.db.query(
        `CREATE INDEX IF NOT EXISTS idx_email_log_due ON email_log(status, scheduled_at)`,
      );
      // One row per (user, Free-onboarding template) ever, so concurrent
      // enrollments (e.g. a double-clicked "Select Free") can never duplicate.
      // The sequence-uniqueness indexes must apply to AUTOMATIC rows only, so a
      // manual admin send of the same template to the same customer does not
      // collide with their queued/sent sequence row. Recreate them scoped to
      // send_type='auto' (drop first so an older, unscoped index is replaced).
      await this.db.query(`DROP INDEX IF EXISTS idx_email_log_free_uniq`);
      await this.db.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_email_log_free_uniq
           ON email_log(user_id, template)
          WHERE template IN ('free_welcome','free_plan_value','free_ai','free_team','free_upgrade')
            AND send_type = 'auto'`,
      );
      await this.db.query(`DROP INDEX IF EXISTS idx_email_log_onb_uniq`);
      await this.db.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_email_log_onb_uniq
           ON email_log(user_id, template)
          WHERE template IN ('onb_welcome','onb_support','onb_ai','onb_invite_team','onb_connect','onb_system','onb_ready','onb_team')
            AND send_type = 'auto'`,
      );
      // Dedupe key for manual admin sends: at most one row per idempotency key,
      // so a double-clicked "Send Email" can never deliver twice.
      await this.db.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_email_log_manual_idem
           ON email_log(manual_idempotency_key)
          WHERE manual_idempotency_key IS NOT NULL`,
      );
      // Bulk email campaigns (admin-triggered "Send Bulk Email"). One row per
      // campaign; recipient rows live in email_log (send_type='bulk', campaign_id).
      await this.db.query(`
        CREATE TABLE IF NOT EXISTS email_campaigns (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          template VARCHAR(64) NOT NULL,
          subject TEXT,
          created_by UUID,
          client_token TEXT,
          status VARCHAR(16) NOT NULL DEFAULT 'queued',
          total_selected INT NOT NULL DEFAULT 0,
          total_eligible INT NOT NULL DEFAULT 0,
          total_suppressed INT NOT NULL DEFAULT 0,
          total_invalid INT NOT NULL DEFAULT 0,
          total_queued INT NOT NULL DEFAULT 0,
          lang_en INT NOT NULL DEFAULT 0,
          lang_es INT NOT NULL DEFAULT 0,
          lang_pt INT NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`);
      // Idempotent double-click protection at the campaign level.
      await this.db.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_email_campaigns_client_token
           ON email_campaigns(client_token) WHERE client_token IS NOT NULL`,
      );
      // One recipient row per (campaign, user): a retry/re-run can never send the
      // same campaign email twice to the same customer.
      await this.db.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_email_log_campaign_uniq
           ON email_log(campaign_id, user_id) WHERE campaign_id IS NOT NULL`,
      );
      this.schemaReady = true;
        return;
      } catch (err: any) {
        const code = String(err?.code || '');
        const constraint = String(err?.constraint || '');
        const message = String(err?.message || '');

        // A second process/Render instance may still be bootstrapping the same
        // relation. SQLSTATE 23505 against PostgreSQL's pg_class name constraint is
        // a harmless DDL race: wait briefly, then replay the idempotent schema steps.
        const concurrentDdlRace =
          code === '23505' &&
          (constraint === 'pg_class_relname_nsp_index' ||
            message.includes('pg_class_relname_nsp_index'));

        if (concurrentDdlRace && attempt < maxAttempts) {
          this.logger.warn(
            `Concurrent email schema bootstrap detected; retrying (${attempt}/${maxAttempts}).`,
          );
          await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
          continue;
        }

        this.logger.error(
          `email schema ensure failed: ${message || 'unknown error'}${code ? ` [${code}]` : ''}`,
        );
        return;
      }
    }
  }

  // ---- config / urls ----
  // Email CTAs need ONE absolute base URL. APP_URL / FRONTEND_URL are sometimes set
  // to a comma-separated CORS origin LIST (e.g. "a.com,https://www.a.com,http://localhost:5173"),
  // which would otherwise produce a broken link like "<list>/activate-free". Resolve
  // to a single clean origin: prefer the first https, non-localhost entry, then any
  // non-localhost entry, then the first entry; strip a trailing slash.
  appUrl(): string {
    const raw =
      this.config.get('APP_URL') ||
      this.config.get('FRONTEND_URL') ||
      'https://www.cortexaaicrm.com';
    const parts = String(raw)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const isLocal = (u: string) => /localhost|127\.0\.0\.1|:\d{2,5}\b/i.test(u);
    const pick =
      parts.find((p) => /^https:\/\//i.test(p) && !isLocal(p)) ||
      parts.find((p) => !isLocal(p)) ||
      parts[0] ||
      'https://www.cortexaaicrm.com';
    return pick.replace(/\/+$/, '');
  }
  private backendUrl(): string {
    return this.config.get('BACKEND_URL') || 'https://backend.cortexaaicrm.com';
  }
  private supportEmail(): string {
    return this.config.get('SUPPORT_EMAIL') || 'support@cortexaaicrm.com';
  }
  private continueUrl(): string {
    return (
      this.config.get('ABANDONED_SIGNUP_CTA_URL') || `${this.appUrl()}/trial`
    );
  }
  private editorialUrl(lang: string): string {
    const prefix = lang === 'es' ? '/es' : lang === 'pt' ? '/pt' : '';
    return `${this.appUrl()}${prefix}/editorial/business`;
  }
  // Onboarding / account-setup page for the getting-started email (never the
  // plain homepage).
  private onboardingUrl(): string {
    return (
      this.config.get('ONBOARDING_URL') ||
      `${this.appUrl()}/dashboard/ai-cortexa-setup`
    );
  }
  // Billing page for retry-payment and reactivate links.
  private billingUrl(): string {
    return this.config.get('BILLING_URL') || `${this.appUrl()}/account/billing`;
  }

  private sendgridConfig(): { key: string; from: string; name?: string } | null {
    const key = this.config.get('SENDGRID_API_KEY');
    const from =
      this.config.get('SENDGRID_FROM_EMAIL') || this.config.get('EMAIL_FROM');
    const name = this.config.get('SENDGRID_FROM_NAME');
    return key && from ? { key, from, name } : null;
  }

  // SendGrid requires from.email to be a BARE address. Our EMAIL_FROM is often
  // stored in SMTP "Display Name <email@x>" form (accepted by nodemailer, but
  // rejected by SendGrid as "the from email does not contain a valid address").
  // Parse either shape into { email, name } so the same verified sender works on
  // both providers, and default a friendly From name when none is given.
  private parseSender(
    raw: string,
    fallbackName?: string,
  ): { email: string; name?: string } | null {
    const s = String(raw || '').trim();
    if (!s) return null;
    const m = s.match(/^\s*(.*?)\s*<\s*([^<>]+?)\s*>\s*$/);
    const email = (m ? m[2] : s).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
    const name = (m && m[1] ? m[1] : fallbackName || '')
      .replace(/^["']|["']$/g, '')
      .trim();
    return name ? { email, name } : { email };
  }

  private buildSmtp() {
    const host = this.config.get('SMTP_HOST');
    const user = this.config.get('SMTP_USER');
    const pass = this.config.get('SMTP_PASS');
    const from = this.config.get('EMAIL_FROM') || user;
    const port = Number(this.config.get('SMTP_PORT')) || 587;
    if (!host || !user || !pass || !from) return null;
    return {
      from,
      transporter: nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
      }),
    };
  }

  // Our own open-pixel + click-redirect, used only on the SMTP path (SendGrid
  // does its own tracking natively + via the Event Webhook).
  private addTracking(html: string, token: string): string {
    const base = `${this.backendUrl()}/api/email/track`;
    const tracked = html.replace(
      /href="(https?:\/\/[^"]+)"/g,
      (_m, url) => `href="${base}/click/${token}?u=${encodeURIComponent(url)}"`,
    );
    return `${tracked}<img src="${base}/open/${token}.png" alt="" width="1" height="1" style="display:none" />`;
  }

  // ---- low-level delivery (SendGrid preferred, else SMTP) ----
  private async deliver(opts: {
    to: string;
    subject: string;
    html: string;
    text: string;
    token: string;
    disableTracking?: boolean;
    // Optional Reply-To override (e.g. the visitor on a public contact form).
    // Omitted -> replies go to the support inbox, as before.
    replyTo?: { email: string; name?: string };
  }): Promise<{ ok: boolean; provider: string; error?: string; messageId?: string }> {
    const sg = this.sendgridConfig();
    if (sg) {
      const sender = this.parseSender(sg.from, sg.name || 'Cortexa Agentic CRM');
      if (!sender) {
        return {
          ok: false,
          provider: 'sendgrid',
          error:
            `invalid_sender: the configured sender ("${sg.from}") is not a valid email address. ` +
            `Set SENDGRID_FROM_EMAIL to your verified bare sender (e.g. no-reply@cortexaaicrm.com) ` +
            `and optionally SENDGRID_FROM_NAME for the display name.`,
        };
      }
      try {
        const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${sg.key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            personalizations: [
              { to: [{ email: opts.to }], custom_args: { token: opts.token } },
            ],
            from: sender,
            // Replies (and the "Reply to this email" button) route to the real
            // support inbox regardless of the verified From sender.
            reply_to: opts.replyTo || { email: this.supportEmail() },
            subject: opts.subject,
            content: [{ type: 'text/html', value: opts.html }],
            custom_args: { token: opts.token },
            tracking_settings: {
              click_tracking: { enable: !opts.disableTracking, enable_text: false },
              open_tracking: { enable: !opts.disableTracking },
            },
          }),
        });
        if (!res.ok) {
          const t = await res.text().catch(() => '');
          return {
            ok: false,
            provider: 'sendgrid',
            error: `sendgrid ${res.status}: ${t.slice(0, 300)}`,
          };
        }
        return {
          ok: true,
          provider: 'sendgrid',
          messageId: res.headers.get('x-message-id') || undefined,
        };
      } catch (err: any) {
        return { ok: false, provider: 'sendgrid', error: err?.message };
      }
    }
    const tx = this.buildSmtp();
    if (!tx) return { ok: false, provider: 'smtp', error: 'smtp_not_configured' };
    try {
      const info = await tx.transporter.sendMail({
        from: tx.from,
        to: opts.to,
        replyTo: opts.replyTo
          ? opts.replyTo.name
            ? { name: opts.replyTo.name, address: opts.replyTo.email }
            : opts.replyTo.email
          : this.supportEmail(),
        subject: opts.subject,
        text: opts.text,
        html: opts.html,
      });
      return { ok: true, provider: 'smtp', messageId: info?.messageId || undefined };
    } catch (err: any) {
      return { ok: false, provider: 'smtp', error: err?.message };
    }
  }

  // Security-sensitive invitation URLs must never be passed through click tracking.
  async sendDevInboxInvitation(to: string, conversation: string, url: string, allProjects = false): Promise<boolean> {
    const safe = conversation.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c] || c));
    const access=allProjects?'Access includes existing and future shared Dev Inbox conversations owned by the inviting Admin, until revoked. Private direct conversations require a separate recipient assignment. CRM and Notes are excluded.':'Access is limited to this conversation.';
    const setup='First-time developers: verify your invited email and choose a separate Dev Inbox password (at least 12 characters, maximum 72 bytes). Returning developers: use your existing Dev Inbox password. Sign in at https://www.cortexaaicrm.com/dev-inbox after accepting.';
    const result = await this.deliver({
      to, subject: 'Dev Inbox invitation: ' + conversation.replace(/[\r\n]/g,' '),
      html: '<p>You have been invited to join <strong>' + safe + '</strong> in Cortexa Dev Inbox.</p><p><a href="' + url + '">Accept invitation</a></p><p>This link is valid for 48 hours and can be used only once. ' + access + '</p><p>' + setup + '</p>',
      text: 'Accept your invitation to ' + conversation + ': ' + url + ' (one-time link, valid for 48 hours). ' + access + ' ' + setup,
      token: crypto.randomUUID(), disableTracking: true,
    });
    return result.ok;
  }

  private providerName(): string {
    return this.sendgridConfig() ? 'sendgrid' : 'smtp';
  }

  private htmlFor(rawHtml: string, token: string): string {
    // SendGrid tracks natively; only the SMTP path needs our pixel/redirect.
    return this.sendgridConfig() ? rawHtml : this.addTracking(rawHtml, token);
  }

  // ---- immediate send (welcome) : inserts a fresh email_log row ----
  async send(opts: {
    to: string;
    userId?: string | null;
    template: TemplateName;
    language?: string;
    vars: TemplateVars;
  }): Promise<SendResult> {
    await this.ensureSchema();
    const token = crypto.randomUUID();
    const rendered = renderTemplate(opts.template, opts.language, opts.vars);
    const html = this.htmlFor(rendered.html, token);

    const result = await this.deliver({
      to: opts.to,
      subject: rendered.subject,
      html,
      text: rendered.text,
      token,
    });
    const status: 'sent' | 'skipped' | 'error' = result.ok
      ? 'sent'
      : result.error === 'smtp_not_configured'
        ? 'skipped'
        : 'error';
    if (status === 'error') {
      this.logger.error(
        `Platform email '${opts.template}' to ${opts.to} failed: ${result.error}`,
      );
    } else if (status === 'skipped') {
      this.logger.warn(
        `Platform email '${opts.template}' not sent to ${opts.to}: no email provider configured (set SENDGRID_API_KEY + SENDGRID_FROM_EMAIL, or SMTP_*).`,
      );
    }
    try {
      await this.db.query(
        `INSERT INTO email_log
           (user_id, to_email, template, language, subject, status, error, provider, track_token, sent_at, message_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          opts.userId || null,
          opts.to,
          opts.template,
          String(opts.language || 'en').slice(0, 5),
          rendered.subject,
          status,
          result.ok ? null : result.error?.slice(0, 500),
          result.provider,
          token,
          status === 'sent' ? new Date() : null,
          result.messageId || null,
        ],
      );
    } catch (err: any) {
      this.logger.error(`email_log insert failed: ${err?.message}`);
    }
    return {
      sent: result.ok,
      status,
      reason: result.ok ? undefined : result.error,
      provider: result.provider,
      messageId: result.messageId,
    };
  }


  // ---- paid-account email verification ---------------------------------
  // Payment confirmation and email verification are separate trust boundaries.
  // Nuvei calls beginPaidEmailVerification only after a verified payment result.
  // Raw verification tokens are returned only long enough to build the email URL;
  // the database stores SHA-256 hashes only.
  private async ensurePaidVerificationSchema(): Promise<void> {
    await this.ensureSchema();
    const cols = [
      `email_verified_at TIMESTAMPTZ`,
      `account_status VARCHAR(48) DEFAULT 'registered'`,
      `payment_confirmed_at TIMESTAMPTZ`,
      `account_activated_at TIMESTAMPTZ`,
      `verification_email_sent_at TIMESTAMPTZ`,
      `verification_email_resent_at TIMESTAMPTZ`,
      `verification_email_initial_claimed_at TIMESTAMPTZ`,
      `pending_email_changed_at TIMESTAMPTZ`,
      `verification_failed_at TIMESTAMPTZ`,
      `pending_payment_status VARCHAR(32)`,
    ];
    for (const c of cols) await this.db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ${c}`);
    await this.db.query(`CREATE TABLE IF NOT EXISTS email_verification_tokens (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash CHAR(64) NOT NULL UNIQUE, expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ, invalidated_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await this.db.query(`CREATE INDEX IF NOT EXISTS idx_email_verification_tokens_user ON email_verification_tokens(user_id, created_at DESC)`);
    await this.db.query(`CREATE TABLE IF NOT EXISTS account_activation_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      event_type VARCHAR(64) NOT NULL, metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  }

  private verificationHash(raw: string): string {
    return crypto.createHash('sha256').update(raw).digest('hex');
  }

  private verificationPrefix(lang: string, landingPage?: string | null): string {
    if (/\/es-ec(?:[/?#]|$)/i.test(String(landingPage || ''))) return '/es-ec';
    return lang === 'es' ? '/es' : lang === 'pt' ? '/pt' : '';
  }

  private maskEmail(email: string): string {
    const [local, domain] = String(email || '').split('@');
    if (!domain) return '••••';
    return `${(local || '').slice(0, 1)}••••@${domain}`;
  }

  private async activationEvent(userId: string, type: string, metadata: any = {}): Promise<void> {
    await this.db.query(
      `INSERT INTO account_activation_events(user_id,event_type,metadata) VALUES ($1,$2,$3::jsonb)`,
      [userId, type, JSON.stringify(metadata || {})],
    ).catch(() => {});
  }

  private verificationEmailCopy(lang: string, name: string | null, url: string) {
    const first = name ? String(name).trim().split(/\s+/)[0] : '';
    const l = lang === 'es' || lang === 'pt' ? lang : 'en';
    const copy: any = {
      en: { subject:'Verify your email to activate Cortexa', hi:`Hi${first ? ` ${first}` : ''},`, paid:'Your payment was received.', verify:'Verify your email to activate your account.', body:'Your Cortexa account is almost ready. Confirm this email address to activate your plan and continue to workspace selection.', button:'Verify My Email', exp:'This secure link expires in 60 minutes and can only be used once.', fallback:"If the button doesn't work, copy and paste the secure verification link into your browser.", ignore:"If you didn’t create this Cortexa account, you can safely ignore this email.", help:'Need help? Contact Cortexa Support.' },
      es: { subject:'Verifica tu correo para activar Cortexa', hi:`Hola${first ? ` ${first}` : ''},`, paid:'Tu pago fue recibido.', verify:'Verifica tu correo electrónico para activar tu cuenta.', body:'Tu cuenta de Cortexa está casi lista. Confirma esta dirección de correo para activar tu plan y continuar a la selección de espacio de trabajo.', button:'Verificar mi correo', exp:'Este enlace seguro vence en 60 minutos y solo puede usarse una vez.', fallback:'Si el botón no funciona, copia y pega el enlace seguro de verificación en tu navegador.', ignore:'Si no creaste esta cuenta de Cortexa, puedes ignorar este correo de forma segura.', help:'¿Necesitas ayuda? Contacta al Soporte de Cortexa.' },
      pt: { subject:'Verifique seu e-mail para ativar a Cortexa', hi:`Olá${first ? ` ${first}` : ''},`, paid:'Seu pagamento foi recebido.', verify:'Verifique seu e-mail para ativar sua conta.', body:'Sua conta Cortexa está quase pronta. Confirme este endereço de e-mail para ativar seu plano e continuar para a seleção do espaço de trabalho.', button:'Verificar meu e-mail', exp:'Este link seguro expira em 60 minutos e só pode ser usado uma vez.', fallback:'Se o botão não funcionar, copie e cole o link seguro de verificação no navegador.', ignore:'Se você não criou esta conta Cortexa, pode ignorar este e-mail com segurança.', help:'Precisa de ajuda? Entre em contato com o Suporte Cortexa.' },
    }[l];
    const html = `<div style="margin:0;background:#f7f9fc;padding:36px 16px;font-family:Arial,sans-serif;color:#14233f"><div style="max-width:680px;margin:auto;background:#fff;padding:44px 54px;text-align:center;border-radius:14px"><div style="font-size:30px;letter-spacing:10px;font-weight:700;color:#071a3b">CORTEXA</div><div style="font-size:11px;letter-spacing:5px;color:#6d7890;margin-top:5px">AGENTIC CRM</div><div style="margin:32px auto 20px;width:52px;height:52px;line-height:52px;border:2px solid #356cf5;border-radius:50%;color:#356cf5;font-size:26px">✓</div><p style="font-size:19px;color:#53617a">${copy.hi}</p><h1 style="font-size:32px;margin:8px 0;color:#071a3b">${copy.paid}</h1><h2 style="font-size:24px;font-weight:500;color:#5f6e89;margin:0 0 26px">${copy.verify}</h2><p style="font-size:17px;line-height:1.55;color:#53617a">${copy.body}</p><a href="${url}" style="display:inline-block;margin:14px 0 20px;padding:17px 42px;background:#356cf5;color:#fff;text-decoration:none;border-radius:9px;font-weight:700;font-size:17px">${copy.button}</a><p style="font-size:14px;color:#66758e">${copy.exp}</p><hr style="border:0;border-top:1px solid #e2e7ef;margin:28px 0"><p style="font-size:13px;line-height:1.55;color:#66758e">${copy.fallback}<br><a href="${url}" style="color:#1769f6;word-break:break-all">${url}</a></p><p style="font-size:13px;line-height:1.55;color:#66758e">${copy.ignore}<br>${copy.help}</p><div style="margin-top:28px;color:#9aa5b7;font-size:12px">Cortexa • Secure account verification</div></div></div>`;
    const text = `${copy.hi}\n\n${copy.paid}\n${copy.verify}\n\n${copy.body}\n\n${copy.button}: ${url}\n\n${copy.exp}\n${copy.fallback}\n${url}\n\n${copy.ignore}\n${copy.help}`;
    return { ...copy, html, text };
  }

  private async issuePaidVerification(userId: string, kind: 'initial'|'resend'|'email_changed'): Promise<{ sent: boolean; email: string; maskedEmail: string; message: string }> {
    await this.ensurePaidVerificationSchema();
    const { rows } = await this.db.query(
      `SELECT id,email,name,COALESCE(preferred_language,'en') AS lang,landing_page,email_verified_at,
              payment_confirmed_at,account_status,verification_email_sent_at,verification_email_resent_at
         FROM users WHERE id=$1 LIMIT 1`, [userId]);
    const u = rows[0];
    if (!u) throw new BadRequestException('Account not found.');
    if (!u.payment_confirmed_at) throw new ForbiddenException('Payment has not been confirmed.');
    if (u.email_verified_at) return { sent:false, email:u.email, maskedEmail:this.maskEmail(u.email), message:'Email is already verified.' };
    if (kind === 'resend' && u.verification_email_resent_at && Date.now() - new Date(u.verification_email_resent_at).getTime() < 60_000) {
      throw new HttpException('Please wait before requesting another verification email.', HttpStatus.TOO_MANY_REQUESTS);
    }

    const raw = crypto.randomBytes(32).toString('base64url');
    const hash = this.verificationHash(raw);
    await this.db.query(`UPDATE email_verification_tokens SET invalidated_at=NOW() WHERE user_id=$1 AND used_at IS NULL AND invalidated_at IS NULL`, [userId]);
    await this.db.query(`INSERT INTO email_verification_tokens(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+INTERVAL '60 minutes')`, [userId, hash]);
    const prefix = this.verificationPrefix(u.lang, u.landing_page);
    const url = `${this.appUrl()}${prefix}/verify-email?token=${encodeURIComponent(raw)}`;
    const copy = this.verificationEmailCopy(u.lang, u.name, url);
    const result = await this.sendCustomEmail({ to:u.email, userId, subject:copy.subject, html:copy.html, text:copy.text, template:'email_verification', language:u.lang });
    if (result.sent) {
      await this.db.query(`UPDATE users SET verification_email_sent_at=COALESCE(verification_email_sent_at,NOW()), verification_email_resent_at=CASE WHEN $2 <> 'initial' THEN NOW() ELSE verification_email_resent_at END WHERE id=$1`, [userId, kind]);
      await this.activationEvent(userId, kind === 'initial' ? 'verification_email_sent' : kind === 'resend' ? 'verification_email_resent' : 'verification_email_sent');
      // GA4 (Measurement Protocol, off unless configured): one event per email
      // actually sent. Fire-and-forget so analytics never delays the email flow.
      void this.reportVerificationEmailSent(userId, kind, u.lang);
    }
    return { sent:result.sent, email:u.email, maskedEmail:this.maskEmail(u.email), message:result.sent ? 'A new verification email was sent.' : 'The verification email could not be sent.' };
  }

  /**
   * verification_email_sent to GA4 via the Measurement Protocol, same gating as
   * the renewal / payment reporting (GA4_MEASUREMENT_ID + GA4_API_SECRET, off
   * unless both are set). GA4 only, never Google Ads. Called once per email that
   * was actually sent. Uses the paying browser's GA4 client id stored on the
   * customer's latest Nuvei subscription when there is one.
   */
  private async reportVerificationEmailSent(userId: string, kind: string, lang: string): Promise<void> {
    try {
      if (!ga4Settings(this.config)) return;
      let clientId: string | null = null;
      try {
        const { rows } = await this.db.query(
          `SELECT acquisition->>'ga_client_id' AS cid FROM nuvei_subscriptions
            WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [userId],
        );
        clientId = cleanGaClientId(rows[0]?.cid);
      } catch {
        /* no Nuvei table / column here: use the synthetic id */
      }
      await sendGa4Event(
        this.config,
        {
          clientId: clientId || `server.${userId}`,
          userId,
          name: 'verification_email_sent',
          params: { kind, language: lang || 'en' },
        },
        (m) => this.logger.log(`${m} (user ${userId})`),
      );
    } catch (err: any) {
      this.logger.warn(`verification_email_sent reporting skipped: ${err?.message || 'error'}`);
    }
  }

  async beginPaidEmailVerification(userId: string, finalPaymentStatus: 'trialing' | 'active' = 'active'): Promise<void> {
    await this.ensurePaidVerificationSchema();

    // Payment confirmation and the first verification-email delivery are two
    // separate side effects. A provider callback may be retried after payment
    // was committed but before (or while) email delivery failed. Claim the
    // initial email independently so that state is recoverable without allowing
    // concurrent callback deliveries to send duplicate verification emails.
    const claim = await this.db.transaction(async (client) => {
      // Serialize this very small claim section per customer. The external mail
      // call happens after the transaction is released.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [String(userId)]);

      const { rows } = await client.query(
        `UPDATE users
            SET payment_confirmed_at=COALESCE(payment_confirmed_at,NOW()),
                account_status='paid_email_verification_pending',
                payment_status='paid_email_verification_pending',
                pending_payment_status=COALESCE(pending_payment_status,$2),
                checkout_status='paid',
                verification_email_initial_claimed_at=NOW(),
                updated_at=NOW()
          WHERE id=$1
            AND email_verified_at IS NULL
            AND verification_email_sent_at IS NULL
            AND (verification_email_initial_claimed_at IS NULL
                 OR verification_email_initial_claimed_at < NOW() - INTERVAL '5 minutes')
          RETURNING id, (payment_confirmed_at = updated_at) AS first_payment_claim`,
        [userId, finalPaymentStatus],
      );
      return rows[0] || null;
    });

    if (!claim) return;

    // activationEvent is intentionally idempotent only at the reporting level;
    // record payment confirmation when this path first establishes it.
    await this.activationEvent(userId, 'payment_confirmed');

    try {
      const result = await this.issuePaidVerification(userId, 'initial');
      if (!result.sent) {
        // Release the delivery claim immediately so a verified Nuvei callback
        // retry (or a later recovery attempt) can try the email again.
        await this.db.query(
          `UPDATE users SET verification_email_initial_claimed_at=NULL WHERE id=$1 AND verification_email_sent_at IS NULL`,
          [userId],
        );
      }
    } catch (err) {
      await this.db.query(
        `UPDATE users SET verification_email_initial_claimed_at=NULL WHERE id=$1 AND verification_email_sent_at IS NULL`,
        [userId],
      ).catch(() => undefined);
      throw err;
    }
  }

  async getEmailVerificationStatus(userId: string) {
    await this.ensurePaidVerificationSchema();
    const { rows } = await this.db.query(`SELECT email,email_verified_at,account_status,payment_confirmed_at,account_activated_at,COALESCE(preferred_language,'en') AS language,landing_page FROM users WHERE id=$1`, [userId]);
    const u=rows[0]; if(!u) throw new BadRequestException('Account not found.');
    return { email:u.email, maskedEmail:this.maskEmail(u.email), verified:!!u.email_verified_at, paymentConfirmed:!!u.payment_confirmed_at, accountStatus:u.account_status, language:u.language, market:/\/es-ec(?:[/?#]|$)/i.test(String(u.landing_page||''))?'ec':null, activatedAt:u.account_activated_at };
  }

  async resendPaidVerification(userId: string) { return this.issuePaidVerification(userId, 'resend'); }

  async changePendingVerificationEmail(userId: string, rawEmail: string) {
    await this.ensurePaidVerificationSchema();
    const email=String(rawEmail||'').trim().toLowerCase();
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException('Please enter a valid email address.');
    const { rows }=await this.db.query(`SELECT id,email_verified_at,payment_confirmed_at FROM users WHERE id=$1`,[userId]); const u=rows[0];
    if(!u?.payment_confirmed_at || u.email_verified_at) throw new ForbiddenException('This email address can no longer be changed from verification.');
    const dup=await this.db.query(`SELECT 1 FROM users WHERE LOWER(email)=LOWER($1) AND id<>$2 LIMIT 1`,[email,userId]);
    if(dup.rows.length) throw new ConflictException('That email address is already registered.');
    try {
      await this.db.transaction(async (client) => {
        await client.query(`UPDATE email_verification_tokens SET invalidated_at=NOW() WHERE user_id=$1 AND used_at IS NULL AND invalidated_at IS NULL`,[userId]);
        await client.query(`UPDATE users SET email=$2,pending_email_changed_at=NOW(),verification_email_resent_at=NULL,updated_at=NOW() WHERE id=$1 AND email_verified_at IS NULL`,[userId,email]);
      });
    } catch (err: any) {
      if (err?.code === '23505') throw new ConflictException('That email address is already registered.');
      throw err;
    }
    await this.activationEvent(userId,'email_changed');
    return this.issuePaidVerification(userId,'email_changed');
  }

  private addBillingMonthsUtc(d: Date, months: number): Date {
    const r = new Date(d);
    const day = r.getUTCDate();
    r.setUTCDate(1);
    r.setUTCMonth(r.getUTCMonth() + months);
    const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
    r.setUTCDate(Math.min(day, last));
    return r;
  }

  async verifyPaidEmailToken(rawToken: string) {
    await this.ensurePaidVerificationSchema();
    const raw = String(rawToken || '').trim();
    if (!raw) throw new BadRequestException('Invalid verification link.');

    const hash = this.verificationHash(raw);

    // Cheap pre-check gives friendly invalid/expired/already-verified responses.
    const pre = await this.db.query(
      `SELECT t.id,t.user_id,t.expires_at,t.used_at,t.invalidated_at,
              u.email_verified_at,u.payment_confirmed_at,u.pending_payment_status,
              u.payment_status,u.nuvei_subscription_id,ns.status AS nuvei_subscription_status
         FROM email_verification_tokens t
         JOIN users u ON u.id=t.user_id
         LEFT JOIN nuvei_subscriptions ns ON ns.id=u.nuvei_subscription_id
        WHERE t.token_hash=$1
        LIMIT 1`,
      [hash],
    );
    const first = pre.rows[0];
    if (!first) throw new BadRequestException('Invalid verification link.');
    if (first.email_verified_at) {
      return { verified: true, alreadyVerified: true };
    }
    if (!first.payment_confirmed_at) {
      await this.activationEvent(first.user_id, 'verification_failed', {
        reason: 'payment_not_confirmed',
      });
      throw new ForbiddenException('Payment has not been confirmed.');
    }
    const terminalPayment = ['refunded','canceled','cancelled','suspended','expired','failed','payment_failed'];
    if (terminalPayment.includes(String(first.payment_status || '').toLowerCase()) ||
        (first.nuvei_subscription_id && String(first.nuvei_subscription_status || '') !== 'verification_pending')) {
      await this.activationEvent(first.user_id, 'verification_failed', { reason: 'payment_no_longer_eligible' });
      throw new ForbiddenException('This payment is no longer eligible for account activation.');
    }
    if (first.invalidated_at || first.used_at) {
      await this.activationEvent(first.user_id, 'verification_failed', {
        reason: 'invalidated',
      });
      throw new BadRequestException('Invalid verification link.');
    }
    if (new Date(first.expires_at).getTime() <= Date.now()) {
      await this.db.query(
        `UPDATE users SET verification_failed_at=NOW() WHERE id=$1`,
        [first.user_id],
      );
      await this.activationEvent(first.user_id, 'verification_expired');
      throw new BadRequestException('Verification link expired.');
    }

    let activationResult: any = null;

    const result = await this.db.transaction(async (client) => {
      const locked = await client.query(
        `SELECT t.id,t.user_id,t.expires_at,t.used_at,t.invalidated_at,
                u.email_verified_at,u.payment_confirmed_at,u.pending_payment_status,
                u.payment_status,u.nuvei_subscription_id,ns.status AS nuvei_subscription_status
           FROM email_verification_tokens t
           JOIN users u ON u.id=t.user_id
           LEFT JOIN nuvei_subscriptions ns ON ns.id=u.nuvei_subscription_id
          WHERE t.token_hash=$1
          LIMIT 1
          FOR UPDATE OF t,u`,
        [hash],
      );
      const r = locked.rows[0];
      if (!r) throw new BadRequestException('Invalid verification link.');
      if (r.email_verified_at) {
        return { verified: true, alreadyVerified: true, userId: r.user_id };
      }
      const terminalPaymentLocked = ['refunded','canceled','cancelled','suspended','expired','failed','payment_failed'];
      if (
        !r.payment_confirmed_at ||
        terminalPaymentLocked.includes(String(r.payment_status || '').toLowerCase()) ||
        (r.nuvei_subscription_id && String(r.nuvei_subscription_status || '') !== 'verification_pending') ||
        r.invalidated_at ||
        r.used_at ||
        new Date(r.expires_at).getTime() <= Date.now()
      ) {
        throw new BadRequestException('Invalid verification link.');
      }

      // If this payment came from Nuvei, promote its subscription inside this
      // same transaction. SQL/manual test accounts can still use the fallback.
      activationResult = this.paidActivationHandler
        ? await this.paidActivationHandler.activate(client, r.user_id)
        : null;

      const finalStatus =
        activationResult?.paymentStatus ||
        (['trialing', 'active', 'paid'].includes(
          String(r.pending_payment_status || ''),
        )
          ? String(r.pending_payment_status)
          : 'active');

      const claim = await client.query(
        `UPDATE email_verification_tokens
            SET used_at=NOW(), invalidated_at=NOW()
          WHERE id=$1
            AND used_at IS NULL
            AND invalidated_at IS NULL
            AND expires_at>NOW()
          RETURNING user_id`,
        [r.id],
      );
      if (!claim.rows.length) {
        throw new BadRequestException('Invalid verification link.');
      }

      await client.query(
        `UPDATE email_verification_tokens
            SET invalidated_at=NOW()
          WHERE user_id=$1
            AND id<>$2
            AND used_at IS NULL
            AND invalidated_at IS NULL`,
        [r.user_id, r.id],
      );

      const activated = await client.query(
        `UPDATE users
            SET email_verified_at=NOW(),
                is_active=true,
                account_status='active',
                account_activated_at=NOW(),
                payment_status=$2,
                pending_payment_status=NULL,
                plan=COALESCE($3,plan),
                nuvei_subscription_id=COALESCE($4,nuvei_subscription_id),
                trial_ends_at=CASE
                  WHEN $5::timestamptz IS NOT NULL THEN $5::timestamptz
                  ELSE trial_ends_at
                END,
                updated_at=NOW()
          WHERE id=$1
            AND email_verified_at IS NULL
            AND payment_confirmed_at IS NOT NULL
          RETURNING id`,
        [
          r.user_id,
          finalStatus,
          activationResult?.plan || null,
          activationResult?.subscriptionId || null,
          activationResult?.trialEnd || null,
        ],
      );
      if (!activated.rows.length) {
        throw new BadRequestException('Account could not be activated.');
      }

      return {
        verified: true,
        alreadyVerified: false,
        accountStatus: 'active',
        userId: r.user_id,
      };
    });

    // Side effects only AFTER the transaction committed.
    if (!result.alreadyVerified) {
      if (activationResult && this.paidActivationHandler?.afterCommit) {
        try {
          await this.paidActivationHandler.afterCommit(activationResult);
        } catch (err: any) {
          this.logger.warn(
            `post-verification billing mirror failed: ${err?.message}`,
          );
        }
      }

      await this.activationEvent(result.userId, 'verification_completed');
      await this.activationEvent(result.userId, 'account_activated');
      await this.sendWelcomeOnceByUserId(result.userId);
      await this.sendGettingStartedOnce({ userId: result.userId });
    }

    return {
      verified: true,
      alreadyVerified: !!result.alreadyVerified,
      accountStatus: 'active',
    };
  }

  // ---- admin free-form email (composed from the Customers hub) ----
  // Sends a raw subject/html through the same provider (SendGrid preferred, else
  // SMTP) and records it in email_log like any other send. Never throws.
  async sendCustomEmail(opts: {
    to: string;
    userId?: string | null;
    subject: string;
    html: string;
    text?: string;
    template?: string;
    language?: string;
    replyTo?: { email: string; name?: string };
  }): Promise<SendResult> {
    await this.ensureSchema();
    const token = crypto.randomUUID();
    const html = this.htmlFor(opts.html, token);
    const result = await this.deliver({
      to: opts.to,
      subject: opts.subject,
      html,
      text: opts.text || opts.html.replace(/<[^>]+>/g, ' '),
      token,
      replyTo: opts.replyTo,
    });
    const status: 'sent' | 'skipped' | 'error' = result.ok
      ? 'sent'
      : result.error === 'smtp_not_configured'
        ? 'skipped'
        : 'error';
    try {
      await this.db.query(
        `INSERT INTO email_log
           (user_id, to_email, template, language, subject, status, error, provider, track_token, sent_at, message_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          opts.userId || null,
          opts.to,
          opts.template || 'admin_custom',
          String(opts.language || 'en').slice(0, 5),
          opts.subject,
          status,
          result.ok ? null : result.error?.slice(0, 500),
          result.provider,
          token,
          status === 'sent' ? new Date() : null,
          result.messageId || null,
        ],
      );
    } catch (err: any) {
      this.logger.error(`${opts.template || 'admin_custom'} email_log insert failed: ${err?.message}`);
    }
    return {
      sent: result.ok,
      status,
      reason: result.ok ? undefined : result.error,
      provider: result.provider,
      messageId: result.messageId,
    };
  }

  // ---- abandoned sequence: schedule at signup, cancel on pay, worker sends ----

  // Queue the 3 abandoned emails as 'scheduled' rows. Idempotent per user (only
  // schedules templates that are not already queued/sent for them).
  async scheduleAbandonedSequence(
    userId: string,
    email: string,
    lang: string,
  ): Promise<void> {
    if (!userId || !email) return;
    await this.ensureSchema();
    const plan: Array<[TemplateName, string]> = [
      ['abandoned_1', "INTERVAL '7 minutes'"],
      ['abandoned_2', "INTERVAL '24 hours'"],
      ['abandoned_3', "INTERVAL '72 hours'"],
    ];
    for (const [template, iv] of plan) {
      try {
        await this.db.query(
          `INSERT INTO email_log
             (user_id, to_email, template, language, status, scheduled_at, track_token, created_at)
           SELECT $1::uuid, $2::text, $3::text, $4::text, 'scheduled', NOW() + ${iv}, gen_random_uuid(), NOW()
            WHERE NOT EXISTS (
              SELECT 1 FROM email_log
               WHERE user_id = $1::uuid AND template = $3::text
                 AND status IN ('scheduled', 'sent')
            )`,
          [userId, email, template, String(lang || 'en').slice(0, 5)],
        );
      } catch (err: any) {
        this.logger.error(`schedule ${template} failed: ${err?.message}`);
      }
    }
  }

  // ---- incomplete-registration recovery (Free-plan recovery email) ----

  private recoveryUrl(rawToken: string): string {
    const base =
      this.config.get('RECOVERY_CTA_BASE_URL') ||
      `${this.appUrl()}/activate-free`;
    return `${base}?token=${encodeURIComponent(rawToken)}`;
  }

  private hashRecoveryToken(raw: string): string {
    return crypto.createHash('sha256').update(String(raw)).digest('hex');
  }

  // Queue the single recovery email as a 'scheduled' row, ~2 minutes out.
  // Idempotent per user (only one recovery row is ever queued/sent), so at most
  // one recovery email is ever sent per incomplete registration.
  async scheduleRecoveryEmail(
    userId: string,
    email: string,
    lang: string,
  ): Promise<void> {
    if (!userId || !email) return;
    await this.ensureSchema();
    try {
      await this.db.query(
        `INSERT INTO email_log
           (user_id, to_email, template, language, status, scheduled_at, track_token, created_at)
         SELECT $1::uuid, $2::text, 'recovery', $3::text, 'scheduled', NOW() + INTERVAL '2 minutes', gen_random_uuid(), NOW()
          WHERE NOT EXISTS (
            SELECT 1 FROM email_log
             WHERE user_id = $1::uuid AND template = 'recovery'
               AND status IN ('scheduled', 'sending', 'sent')
          )`,
        [userId, email, String(lang || 'en').slice(0, 5)],
      );
    } catch (err: any) {
      this.logger.error(`schedule recovery failed: ${err?.message}`);
    }
  }

  // Cron worker: send due recovery emails, re-checking the account per row so a
  // user who has since activated ANY plan (Free or paid) is canceled, never sent.
  // A fresh single-use activation token is minted at send time; only its hash is
  // stored on the user. At most one recovery email per account.
  async sendRecoveryDue(): Promise<void> {
    await this.ensureSchema();
    let due: any[] = [];
    try {
      const { rows } = await this.db.query(
        `SELECT el.id, el.track_token, el.language, el.to_email, el.user_id,
                u.name, u.payment_status, u.checkout_status, u.selected_plan,
                u.recovery_email_sent_at
           FROM email_log el
           JOIN users u ON u.id = el.user_id
          WHERE el.template = 'recovery'
            AND el.status = 'scheduled'
            AND el.scheduled_at <= NOW()
          ORDER BY el.scheduled_at ASC
          LIMIT 200`,
      );
      due = rows;
    } catch (err: any) {
      this.logger.error(`sendRecoveryDue query failed: ${err?.message}`);
      return;
    }

    for (const r of due) {
      const ps = String(r.payment_status || '').toLowerCase();
      const cs = String(r.checkout_status || '').toLowerCase();
      // Account has moved on (chose/activated any plan) — cancel, do not send.
      const hasPlan =
        ps === 'free' ||
        ps === 'active' ||
        ps === 'paid' ||
        cs === 'free' ||
        cs === 'paid' ||
        !!r.selected_plan;
      if (hasPlan || r.recovery_email_sent_at) {
        await this.db.query(
          `UPDATE email_log SET status = 'canceled' WHERE id = $1`,
          [r.id],
        );
        continue;
      }
      // Atomic claim so overlapping runs never double-send this row.
      const claim = await this.db.query(
        `UPDATE email_log SET status = 'sending'
          WHERE id = $1 AND status = 'scheduled' RETURNING id`,
        [r.id],
      );
      if (!claim.rows.length) continue;

      // Fresh single-use activation token (7-day expiry). Store only the hash.
      const rawToken = crypto.randomBytes(32).toString('hex');
      try {
        await this.db.query(
          `UPDATE users
              SET recovery_token = $2,
                  recovery_token_expires = NOW() + INTERVAL '7 days',
                  updated_at = NOW()
            WHERE id = $1`,
          [r.user_id, this.hashRecoveryToken(rawToken)],
        );
      } catch (err: any) {
        this.logger.error(`recovery token store failed: ${err?.message}`);
        await this.db.query(
          `UPDATE email_log SET status = 'scheduled' WHERE id = $1`,
          [r.id],
        );
        continue;
      }

      const rendered = renderTemplate('recovery', r.language, {
        name: r.name,
        ctaUrl: this.recoveryUrl(rawToken),
      });
      const token = r.track_token || crypto.randomUUID();
      const html = this.htmlFor(rendered.html, token);
      const result = await this.deliver({
        to: r.to_email,
        subject: rendered.subject,
        html,
        text: rendered.text,
        token,
      });
      const status = result.ok
        ? 'sent'
        : result.error === 'smtp_not_configured'
          ? 'skipped'
          : 'error';
      await this.db.query(
        `UPDATE email_log
            SET status = $2::text, subject = $3, provider = $4, error = $5, track_token = $6,
                sent_at = CASE WHEN $2::text = 'sent' THEN NOW() ELSE sent_at END
          WHERE id = $1`,
        [
          r.id,
          status,
          rendered.subject,
          result.provider,
          result.error || null,
          token,
        ],
      );
      if (result.ok) {
        await this.db.query(
          `UPDATE users SET recovery_email_sent_at = NOW()
            WHERE id = $1 AND recovery_email_sent_at IS NULL`,
          [r.user_id],
        );
      } else if (status === 'skipped') {
        // No email provider configured yet — reset to retry on a later run.
        await this.db.query(
          `UPDATE email_log SET status = 'scheduled' WHERE id = $1`,
          [r.id],
        );
      }
    }
  }

  // Cancel any still-pending abandoned emails for a user (called on payment).
  async cancelScheduled(userId: string): Promise<void> {
    if (!userId) return;
    await this.ensureSchema();
    try {
      await this.db.query(
        `UPDATE email_log SET status = 'canceled'
          WHERE user_id = $1 AND status = 'scheduled'`,
        [userId],
      );
    } catch (err: any) {
      this.logger.error(`cancelScheduled failed: ${err?.message}`);
    }
  }

  // Cron worker: send scheduled abandoned emails that are due, re-checking
  // payment for each (a paid user's remaining queue is canceled, not sent).
  async sendScheduledDue(): Promise<void> {
    await this.ensureSchema();
    let due: any[] = [];
    try {
      const { rows } = await this.db.query(
        `SELECT el.id, el.track_token, el.template, el.language, el.to_email, el.user_id,
                u.name, u.payment_status, u.checkout_status, u.welcome_email_sent_at
           FROM email_log el
           JOIN users u ON u.id = el.user_id
          WHERE el.status = 'scheduled'
            AND el.scheduled_at <= NOW()
            AND el.template IN ('abandoned_1', 'abandoned_2', 'abandoned_3')
          ORDER BY el.scheduled_at ASC
          LIMIT 200`,
      );
      due = rows;
    } catch (err: any) {
      this.logger.error(`sendScheduledDue query failed: ${err?.message}`);
      return;
    }

    for (const r of due) {
      const paid =
        r.payment_status === 'active' ||
        r.checkout_status === 'paid' ||
        r.welcome_email_sent_at;
      if (paid) {
        await this.db.query(
          `UPDATE email_log SET status = 'canceled' WHERE id = $1`,
          [r.id],
        );
        continue;
      }
      // Atomic claim so overlapping runs never double-send this row.
      const claim = await this.db.query(
        `UPDATE email_log SET status = 'sending'
          WHERE id = $1 AND status = 'scheduled' RETURNING id`,
        [r.id],
      );
      if (!claim.rows.length) continue;

      const vars: TemplateVars = {
        name: r.name,
        ctaUrl: this.continueUrl(),
      };
      if (r.template === 'abandoned_2') {
        vars.editorialUrl = this.editorialUrl(r.language);
      }
      const rendered = renderTemplate(r.template, r.language, vars);
      const token = r.track_token || crypto.randomUUID();
      const html = this.htmlFor(rendered.html, token);
      const result = await this.deliver({
        to: r.to_email,
        subject: rendered.subject,
        html,
        text: rendered.text,
        token,
      });
      const status = result.ok
        ? 'sent'
        : result.error === 'smtp_not_configured'
          ? 'skipped'
          : 'error';
      await this.db.query(
        `UPDATE email_log
            SET status = $2,
                subject = $3,
                provider = $4,
                error = $5,
                track_token = $6,
                sent_at = CASE WHEN $2::text = 'sent' THEN NOW() ELSE sent_at END
          WHERE id = $1`,
        [
          r.id,
          status,
          rendered.subject,
          result.provider,
          result.ok ? null : result.error?.slice(0, 500),
          token,
        ],
      );
      if (status === 'skipped') {
        // No provider yet: put it back to scheduled so it is retried once set up.
        await this.db.query(
          `UPDATE email_log SET status = 'scheduled' WHERE id = $1`,
          [r.id],
        );
      }
    }
  }

  // ---- Free-user onboarding sequence (signup, day 3, 5, 7, 10) ----

  // Stable per-user unsubscribe token, created lazily and stored once.
  private async getOrCreateUnsubToken(userId: string): Promise<string | null> {
    if (!userId) return null;
    try {
      const { rows } = await this.db.query(
        `SELECT email_unsub_token FROM users WHERE id = $1`,
        [userId],
      );
      if (rows[0]?.email_unsub_token) return rows[0].email_unsub_token;
      const tok = crypto.randomBytes(24).toString('hex');
      await this.db.query(
        `UPDATE users SET email_unsub_token = COALESCE(email_unsub_token, $2) WHERE id = $1`,
        [userId, tok],
      );
      const { rows: after } = await this.db.query(
        `SELECT email_unsub_token FROM users WHERE id = $1`,
        [userId],
      );
      return after[0]?.email_unsub_token || tok;
    } catch {
      return null;
    }
  }

  private unsubUrl(token: string): string {
    return `${this.backendUrl()}/api/email/unsubscribe?token=${encodeURIComponent(token)}`;
  }

  // Public per-user unsubscribe URL (creates the token if missing). Used by the
  // custom-email composers so a bulk blast still carries a working opt-out.
  async unsubscribeUrlForUser(userId: string): Promise<string | null> {
    if (!userId) return null;
    const tok = await this.getOrCreateUnsubToken(userId);
    return tok ? this.unsubUrl(tok) : null;
  }

  // Wrap admin-authored body HTML (from the custom-email composer) in a minimal,
  // responsive email shell. Images inside the body already use max-width:100%;
  // height:auto so they fit desktop + mobile. An unsubscribe footer is added when a
  // link is supplied (bulk campaigns always supply one).
  wrapCustomEmail(
    bodyHtml: string,
    opts?: { unsubscribeUrl?: string | null },
  ): string {
    const unsub = opts?.unsubscribeUrl
      ? `<tr><td style="padding:16px 24px 26px;border-top:1px solid #eeeef2;font-family:Arial,Helvetica,sans-serif;font-size:11.5px;line-height:1.7;color:#98a0ae;text-align:center;">You are receiving this email from Cortexa.<br/><a href="${opts.unsubscribeUrl}" style="color:#7c6cf6;text-decoration:underline;">Unsubscribe</a></td></tr>`
      : '';
    // Responsive container: width:100% capped at 600px so it fills the screen on
    // mobile (no horizontal scroll) and centers at 600px on desktop. An Outlook
    // ghost table pins 600px there (Outlook ignores max-width).
    return (
      `<div style="background:#f4f4f7;margin:0;padding:0;">` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f7;"><tr><td align="center" style="padding:24px 12px;">` +
      `<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0"><tr><td><![endif]-->` +
      `<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;">` +
      `<tr><td style="padding:26px 26px 12px;">${bodyHtml}</td></tr>` +
      unsub +
      `</table>` +
      `<!--[if mso]></td></tr></table><![endif]-->` +
      `</td></tr></table></div>`
    );
  }

  // Enqueue the 5 Free-onboarding emails. Idempotent per (user, template) via the
  // NOT EXISTS guard, so the same signup can never enroll twice.
  async scheduleFreeOnboardingSequence(
    userId: string,
    email: string,
    lang?: string,
  ): Promise<void> {
    if (!userId || !email) return;
    await this.ensureSchema();
    const plan: Array<[TemplateName, string]> = [
      ['free_welcome', "INTERVAL '1 minute'"],
      ['free_plan_value', "INTERVAL '3 days'"],
      ['free_ai', "INTERVAL '5 days'"],
      ['free_team', "INTERVAL '7 days'"],
      ['free_upgrade', "INTERVAL '10 days'"],
    ];
    try {
      for (const [template, iv] of plan) {
        await this.db.query(
          `INSERT INTO email_log
             (user_id, to_email, template, language, status, scheduled_at, track_token, created_at)
           SELECT $1::uuid, $2::text, $3::text, $4::text, 'scheduled', NOW() + ${iv}, gen_random_uuid(), NOW()
            WHERE NOT EXISTS (
              SELECT 1 FROM email_log
               WHERE user_id = $1::uuid AND template = $3::text
                 AND status IN ('scheduled', 'sending', 'sent'))
           ON CONFLICT DO NOTHING`,
          [userId, email, template, String(lang || 'en').slice(0, 5)],
        );
      }
    } catch (err: any) {
      this.logger.error(
        `scheduleFreeOnboardingSequence failed: ${err?.message}`,
      );
    }
  }

  // Per-template CTA (deep-linked to the authenticated page), first name, support,
  // unsubscribe link, and the real Free-plan AI allowance for email #3.
  private freeOnboardingVars(
    template: string,
    name: string | null,
    unsubscribeUrl: string | null,
  ): TemplateVars {
    const app = this.appUrl();
    const cta: Record<string, string> = {
      free_welcome: `${app}/dashboard/home`,
      free_plan_value: `${app}/dashboard/home`,
      free_ai: `${app}/dashboard/ai-center`,
      free_team: `${app}/dashboard/team`,
      free_upgrade: `${app}/pricing`,
    };
    const vars: TemplateVars = {
      name: name ? String(name).trim().split(/\s+/)[0] : null,
      ctaUrl: cta[template] || `${app}/dashboard/home`,
      supportEmail: this.supportEmail(),
    };
    if (unsubscribeUrl) vars.unsubscribeUrl = unsubscribeUrl;
    const addr = this.config.get('EMAIL_BUSINESS_ADDRESS');
    if (addr) vars.businessAddress = addr;
    if (template === 'free_ai') {
      vars.aiAllowance = getPlan('free').limits.aiConversationsPerMonth ?? null;
    }
    return vars;
  }

  // Cron worker: send due Free-onboarding emails, stopping the sequence on upgrade
  // to paid, marketing opt-out, or a hard bounce. Separate from sendScheduledDue.
  async sendFreeOnboardingDue(): Promise<void> {
    await this.ensureSchema();
    let due: any[] = [];
    try {
      const { rows } = await this.db.query(
        `SELECT el.id, el.track_token, el.template, el.language, el.to_email, el.user_id,
                u.name, u.payment_status, u.checkout_status, u.email_opt_out,
                u.email_bounced_at, u.email_unsub_token
           FROM email_log el
           JOIN users u ON u.id = el.user_id
          WHERE el.status = 'scheduled'
            AND el.scheduled_at <= NOW()
            AND el.template IN ('free_welcome','free_plan_value','free_ai','free_team','free_upgrade')
          ORDER BY el.scheduled_at ASC
          LIMIT 200`,
      );
      due = rows;
    } catch (err: any) {
      this.logger.error(`sendFreeOnboardingDue query failed: ${err?.message}`);
      return;
    }

    // At most one Free email per user per sweep, so a backlog (e.g. the flag was
    // off for days, then enabled) goes out one step at a time, not all at once.
    const seenUsers = new Set<string>();
    for (const r of due) {
      const paid =
        r.payment_status === 'active' ||
        r.payment_status === 'paid' ||
        r.checkout_status === 'paid';
      if (paid || r.email_opt_out || r.email_bounced_at) {
        await this.db.query(
          `UPDATE email_log SET status = 'canceled' WHERE id = $1`,
          [r.id],
        );
        continue;
      }
      if (seenUsers.has(r.user_id)) continue;

      // Never send a marketing email without an unsubscribe link. If the token
      // can't be minted (transient DB issue), leave the row scheduled to retry.
      const unsubTok =
        r.email_unsub_token || (await this.getOrCreateUnsubToken(r.user_id));
      if (!unsubTok) continue;

      const claim = await this.db.query(
        `UPDATE email_log SET status = 'sending'
          WHERE id = $1 AND status = 'scheduled' RETURNING id`,
        [r.id],
      );
      if (!claim.rows.length) continue;
      seenUsers.add(r.user_id);

      const vars = this.freeOnboardingVars(
        r.template,
        r.name,
        this.unsubUrl(unsubTok),
      );
      const rendered = renderTemplate(r.template, r.language, vars);
      const token = r.track_token || crypto.randomUUID();
      const html = this.htmlFor(rendered.html, token);
      const result = await this.deliver({
        to: r.to_email,
        subject: rendered.subject,
        html,
        text: rendered.text,
        token,
      });
      const status = result.ok
        ? 'sent'
        : result.error === 'smtp_not_configured'
          ? 'skipped'
          : 'error';
      await this.db.query(
        `UPDATE email_log
            SET status = $2::text, subject = $3, provider = $4, error = $5, track_token = $6,
                sent_at = CASE WHEN $2::text = 'sent' THEN NOW() ELSE sent_at END
          WHERE id = $1`,
        [
          r.id,
          status,
          rendered.subject,
          result.provider,
          result.ok ? null : result.error?.slice(0, 500),
          token,
        ],
      );
      if (status === 'skipped') {
        await this.db.query(
          `UPDATE email_log SET status = 'scheduled' WHERE id = $1`,
          [r.id],
        );
      }
    }
  }

  // Public: opt a user out of marketing/onboarding mail by their unsubscribe
  // token (used by the unsubscribe endpoint) and cancel their queued Free emails.
  async unsubscribeByToken(token: string): Promise<boolean> {
    if (!token) return false;
    await this.ensureSchema();
    try {
      const res = await this.db.query(
        `UPDATE users
            SET email_opt_out = true,
                email_opt_out_at = COALESCE(email_opt_out_at, NOW())
          WHERE email_unsub_token = $1`,
        [token],
      );
      if (res.rowCount) {
        await this.db.query(
          `UPDATE email_log SET status = 'canceled'
            WHERE status = 'scheduled'
              AND user_id IN (SELECT id FROM users WHERE email_unsub_token = $1)`,
          [token],
        );
      }
      return (res.rowCount || 0) > 0;
    } catch (err: any) {
      this.logger.error(`unsubscribeByToken failed: ${err?.message}`);
      return false;
    }
  }

  // ---- Checkout-pending recovery (paid plan selected, payment not completed) ----
  // A dedicated recovery email for customers who start a paid-plan checkout but
  // leave without paying. Scheduled a short delay after the paid plan is selected;
  // the worker ALWAYS re-checks payment and cancels if the account has since paid,
  // so we never tell a paying customer to "finish checkout". Behind
  // CHECKOUT_RECOVERY_EMAILS_ENABLED (default OFF).

  // Resume-checkout link for the customer's selected plan (matches the frontend
  // /checkout?plan=&billing=&source= route), so the CTA drops them straight back
  // into the right checkout with minimal friction.
  private checkoutUrl(plan?: string | null, billing?: string | null): string {
    const base =
      this.config.get('CHECKOUT_RECOVERY_CTA_URL') || `${this.appUrl()}/checkout`;
    const p = String(plan || '').trim();
    const b = ['monthly', 'annual'].includes(String(billing || ''))
      ? String(billing)
      : 'monthly';
    const qs: string[] = [];
    if (p) qs.push(`plan=${encodeURIComponent(p)}`);
    qs.push(`billing=${encodeURIComponent(b)}`);
    qs.push('source=recovery');
    return `${base}?${qs.join('&')}`;
  }

  private async checkoutRecoveryVars(user: {
    id: string;
    email: string;
    lang: string;
    name: string;
  }): Promise<TemplateVars> {
    const first = user.name ? String(user.name).trim().split(/\s+/)[0] : null;
    let plan: string | null = null;
    let billing: string | null = null;
    try {
      const { rows } = await this.db.query(
        `SELECT selected_plan, billing_cycle FROM users WHERE id = $1`,
        [user.id],
      );
      plan = rows[0]?.selected_plan || null;
      billing = rows[0]?.billing_cycle || null;
    } catch {
      /* best-effort: fall back to a plan-less checkout link */
    }
    const url = this.checkoutUrl(plan, billing);
    const tok = await this.getOrCreateUnsubToken(user.id);
    const vars: TemplateVars = {
      name: first,
      ctaUrl: url,
      checkoutUrl: url,
      appUrl: `${this.appUrl()}/dashboard/home`,
      supportEmail: this.supportEmail(),
    };
    if (tok) vars.unsubscribeUrl = this.unsubUrl(tok);
    return vars;
  }

  // Queue ONE checkout-recovery email ~30 min after a paid plan is selected.
  // Idempotent per user (auto rows only), so re-selecting a plan won't duplicate.
  async scheduleCheckoutRecovery(
    userId: string,
    email: string,
    lang?: string,
  ): Promise<void> {
    if (!userId || !email) return;
    await this.ensureSchema();
    try {
      await this.db.query(
        `INSERT INTO email_log
           (user_id, to_email, template, language, status, scheduled_at, track_token, created_at)
         SELECT $1::uuid, $2::text, 'checkout_recovery', $3::text, 'scheduled', NOW() + INTERVAL '30 minutes', gen_random_uuid(), NOW()
          WHERE NOT EXISTS (
            SELECT 1 FROM email_log
             WHERE user_id = $1::uuid AND template = 'checkout_recovery'
               AND send_type = 'auto' AND status IN ('scheduled','sending','sent'))`,
        [userId, email, String(lang || 'en').slice(0, 5)],
      );
    } catch (err: any) {
      this.logger.error(`scheduleCheckoutRecovery failed: ${err?.message}`);
    }
  }

  // Cron worker: send due checkout-recovery emails, re-checking payment per row.
  // A customer who has since paid (or hard-bounced) is canceled, never sent.
  async sendCheckoutRecoveryDue(): Promise<void> {
    await this.ensureSchema();
    let due: any[] = [];
    try {
      const { rows } = await this.db.query(
        `SELECT el.id, el.track_token, el.language, el.to_email, el.user_id,
                u.name, u.payment_status, u.checkout_status, u.selected_plan,
                u.billing_cycle, u.welcome_email_sent_at, u.email_bounced_at
           FROM email_log el
           JOIN users u ON u.id = el.user_id
          WHERE el.template = 'checkout_recovery' AND el.send_type = 'auto'
            AND el.status = 'scheduled' AND el.scheduled_at <= NOW()
          ORDER BY el.scheduled_at ASC
          LIMIT 200`,
      );
      due = rows;
    } catch (err: any) {
      this.logger.error(`sendCheckoutRecoveryDue query failed: ${err?.message}`);
      return;
    }

    for (const r of due) {
      const ps = String(r.payment_status || '').toLowerCase();
      const cs = String(r.checkout_status || '').toLowerCase();
      // ALWAYS re-check: never send "finish your checkout" to someone who has
      // completed it — including a real trial ('trialing'), since they checked out
      // successfully into the trial.
      const paid =
        ps === 'active' ||
        ps === 'paid' ||
        ps === 'trialing' ||
        cs === 'paid' ||
        !!r.welcome_email_sent_at;
      if (paid || r.email_bounced_at) {
        await this.db.query(
          `UPDATE email_log SET status = 'canceled' WHERE id = $1`,
          [r.id],
        );
        continue;
      }
      const claim = await this.db.query(
        `UPDATE email_log SET status = 'sending'
          WHERE id = $1 AND status = 'scheduled' RETURNING id`,
        [r.id],
      );
      if (!claim.rows.length) continue;

      const first = r.name ? String(r.name).trim().split(/\s+/)[0] : null;
      const url = this.checkoutUrl(r.selected_plan, r.billing_cycle);
      const tok = await this.getOrCreateUnsubToken(r.user_id);
      const vars: TemplateVars = {
        name: first,
        ctaUrl: url,
        checkoutUrl: url,
        appUrl: `${this.appUrl()}/dashboard/home`,
        supportEmail: this.supportEmail(),
      };
      if (tok) vars.unsubscribeUrl = this.unsubUrl(tok);
      const rendered = renderTemplate('checkout_recovery', r.language, vars);
      const token = r.track_token || crypto.randomUUID();
      const html = this.htmlFor(rendered.html, token);
      const result = await this.deliver({
        to: r.to_email,
        subject: rendered.subject,
        html,
        text: rendered.text,
        token,
      });
      const status = result.ok
        ? 'sent'
        : result.error === 'smtp_not_configured'
          ? 'skipped'
          : 'error';
      await this.db.query(
        `UPDATE email_log
            SET status = $2::text, subject = $3, provider = $4, error = $5, track_token = $6,
                sent_at = CASE WHEN $2::text = 'sent' THEN NOW() ELSE sent_at END
          WHERE id = $1`,
        [
          r.id,
          status,
          rendered.subject,
          result.provider,
          result.ok ? null : result.error?.slice(0, 500),
          token,
        ],
      );
      if (status === 'skipped') {
        await this.db.query(
          `UPDATE email_log SET status = 'scheduled' WHERE id = $1`,
          [r.id],
        );
      }
    }
  }

  // ---- "Out of AI credits" sequence (Day 0 / Day 2 / Day 5) ----
  // Triggered by AiUnitsService the moment a Free account's AI balance hits 0.
  // Emails the account OWNER. Rows are queued here; sending is gated by the cron
  // behind AI_CREDITS_EMAILS_ENABLED (default OFF). Every send re-checks the live
  // balance/plan and cancels the rest the moment they buy credits or upgrade.

  // Deep-link the CTA to the in-app AI-Unit purchase; support/unsubscribe tokens.
  private aiCreditsVars(
    first: string | null,
    unsubscribeUrl: string | null,
  ): TemplateVars {
    const app = this.appUrl();
    const vars: TemplateVars = {
      name: first,
      ctaUrl: `${app}/dashboard/ai-center?buy=ai-credits`,
      appUrl: `${app}/dashboard/home`,
      aiUnitsUrl: `${app}/dashboard/ai-center?buy=ai-credits`,
      supportEmail: this.supportEmail(),
    };
    if (unsubscribeUrl) vars.unsubscribeUrl = unsubscribeUrl;
    return vars;
  }

  // Queue the Day 0/2/5 sequence for the owner of `teamId`. Idempotent: never
  // opens a second concurrent sequence for the same user.
  async startAiCreditsSequence(teamId: string): Promise<void> {
    if (!teamId) return;
    await this.ensureSchema();
    try {
      const { rows } = await this.db.query(
        `SELECT u.id, u.email, COALESCE(u.preferred_language,'en') AS lang
           FROM teams t JOIN users u ON u.id = t.owner_id
          WHERE t.id = $1 LIMIT 1`,
        [teamId],
      );
      const owner = rows[0];
      if (!owner?.id || !owner?.email) return;

      const active = await this.db.query(
        `SELECT 1 FROM email_log
          WHERE user_id = $1 AND template = 'ai_credits_out' AND send_type = 'auto'
            AND status IN ('scheduled','sending') LIMIT 1`,
        [owner.id],
      );
      if (active.rows.length) return;

      const plan: Array<string> = [
        "INTERVAL '1 minute'", // Day 0 — near-immediate
        "INTERVAL '2 days'", // Day 2
        "INTERVAL '5 days'", // Day 5 — final
      ];
      for (const iv of plan) {
        await this.db.query(
          `INSERT INTO email_log
             (user_id, to_email, template, language, status, scheduled_at, track_token, created_at)
           VALUES ($1, $2, 'ai_credits_out', $3, 'scheduled', NOW() + ${iv}, gen_random_uuid(), NOW())`,
          [owner.id, owner.email, String(owner.lang || 'en').slice(0, 5)],
        );
      }
      this.logger.log(`AI-credits sequence queued for team ${teamId} (user ${owner.id})`);
    } catch (err: any) {
      this.logger.error(`startAiCreditsSequence failed: ${err?.message}`);
    }
  }

  // Cancel any still-scheduled out-of-credits emails for the owner of `teamId`
  // (called the moment they buy credits, so the sequence stops immediately).
  async cancelAiCreditsSequence(teamId: string): Promise<void> {
    if (!teamId) return;
    await this.ensureSchema();
    try {
      await this.db.query(
        `UPDATE email_log SET status = 'canceled'
          WHERE template = 'ai_credits_out' AND status = 'scheduled'
            AND user_id IN (SELECT owner_id FROM teams WHERE id = $1)`,
        [teamId],
      );
    } catch (err: any) {
      this.logger.error(`cancelAiCreditsSequence failed: ${err?.message}`);
    }
  }

  // Cron worker: send due out-of-credits emails. Re-checks the live balance/plan
  // per row — a customer who has since bought credits or upgraded is canceled,
  // never sent. One email per user per sweep. Hard off unless the cron flag is on.
  async sendAiCreditsDue(): Promise<void> {
    await this.ensureSchema();
    let due: any[] = [];
    try {
      const { rows } = await this.db.query(
        `SELECT el.id, el.track_token, el.language, el.to_email, el.user_id,
                u.name, u.payment_status, u.checkout_status,
                u.email_opt_out, u.email_bounced_at, u.email_unsub_token,
                COALESCE(u.team_id, (SELECT id FROM teams WHERE owner_id = u.id LIMIT 1)) AS team_id
           FROM email_log el
           JOIN users u ON u.id = el.user_id
          WHERE el.template = 'ai_credits_out' AND el.send_type = 'auto'
            AND el.status = 'scheduled' AND el.scheduled_at <= NOW()
          ORDER BY el.scheduled_at ASC
          LIMIT 200`,
      );
      due = rows;
    } catch (err: any) {
      this.logger.error(`sendAiCreditsDue query failed: ${err?.message}`);
      return;
    }

    const seenUsers = new Set<string>();
    for (const r of due) {
      // A paid/unlimited plan is never out of AI, so it never gets this email.
      const paid =
        r.payment_status === 'active' ||
        r.payment_status === 'paid' ||
        r.payment_status === 'trialing' ||
        r.checkout_status === 'paid';
      // Re-check the LIVE balance: any remaining credits (a purchase) stops it.
      let hasCredits = false;
      if (!paid && r.team_id) {
        try {
          const bal = await this.db.query(
            `SELECT a.free_used, a.purchased_balance,
                    COALESCE((c.config->>'freeAllowance')::int, 50) AS allowance
               FROM ai_unit_accounts a
               LEFT JOIN ai_unit_config c ON c.id = 1
              WHERE a.team_id = $1`,
            [r.team_id],
          );
          const a = bal.rows[0];
          if (a) {
            const remaining =
              Math.max(0, (a.allowance || 50) - (a.free_used || 0)) +
              Math.max(0, a.purchased_balance || 0);
            hasCredits = remaining > 0;
          }
        } catch {
          // If the balance can't be read, do NOT send (fail safe).
          hasCredits = true;
        }
      }
      if (paid || hasCredits || r.email_opt_out || r.email_bounced_at) {
        await this.db.query(
          `UPDATE email_log SET status = 'canceled'
            WHERE user_id = $1 AND template = 'ai_credits_out' AND status = 'scheduled'`,
          [r.user_id],
        );
        continue;
      }
      if (seenUsers.has(r.user_id)) continue;

      const unsubTok =
        r.email_unsub_token || (await this.getOrCreateUnsubToken(r.user_id));

      const claim = await this.db.query(
        `UPDATE email_log SET status = 'sending'
          WHERE id = $1 AND status = 'scheduled' RETURNING id`,
        [r.id],
      );
      if (!claim.rows.length) continue;
      seenUsers.add(r.user_id);

      const first = r.name ? String(r.name).trim().split(/\s+/)[0] : null;
      const vars = this.aiCreditsVars(
        first,
        unsubTok ? this.unsubUrl(unsubTok) : null,
      );
      const rendered = renderTemplate('ai_credits_out', r.language, vars);
      const token = r.track_token || crypto.randomUUID();
      const html = this.htmlFor(rendered.html, token);
      const result = await this.deliver({
        to: r.to_email,
        subject: rendered.subject,
        html,
        text: rendered.text,
        token,
      });
      const status = result.ok
        ? 'sent'
        : result.error === 'smtp_not_configured'
          ? 'skipped'
          : 'error';
      await this.db.query(
        `UPDATE email_log
            SET status = $2::text, subject = $3, provider = $4, error = $5, track_token = $6,
                sent_at = CASE WHEN $2::text = 'sent' THEN NOW() ELSE sent_at END
          WHERE id = $1`,
        [
          r.id,
          status,
          rendered.subject,
          result.provider,
          result.ok ? null : result.error?.slice(0, 500),
          token,
        ],
      );
      if (status === 'skipped') {
        await this.db.query(
          `UPDATE email_log SET status = 'scheduled' WHERE id = $1`,
          [r.id],
        );
      }
    }
  }

  // ---- New client-approved onboarding sequence (Day 0/1/2/4/6/9/12) ----
  // The 7 approved designs (onb_* templates). Replaces the older Free-onboarding
  // sequence for new Free signups (so there is exactly one welcome), reuses the
  // same provider/log/tracking pipeline, and is default OFF behind
  // ONBOARDING_EMAILS_ENABLED. #6 (onb_team, Day 12) is suppressed for accounts
  // that already hold an active Team workspace entitlement.
  private readonly ONBOARDING_PLAN: Array<[TemplateName, string]> = [
    ['onb_welcome', "INTERVAL '1 minute'"], // Day 0
    ['onb_support', "INTERVAL '1 day'"], // Day 1
    ['onb_ai', "INTERVAL '2 days'"], // Day 2
    ['onb_invite_team', "INTERVAL '3 days'"], // Day 3 — invite your team
    ['onb_connect', "INTERVAL '4 days'"], // Day 4
    ['onb_system', "INTERVAL '6 days'"], // Day 6
    ['onb_ready', "INTERVAL '9 days'"], // Day 9
    ['onb_team', "INTERVAL '12 days'"], // Day 12
  ];

  // Deep-linked CTA targets + support/unsubscribe tokens for the onboarding
  // designs. In-app links open the account's dashboard (locale handled by the
  // app); /pricing is the public commercial page.
  private onboardingVars(
    first: string | null,
    unsubscribeUrl: string | null,
  ): TemplateVars {
    const app = this.appUrl();
    const vars: TemplateVars = {
      name: first,
      ctaUrl: `${app}/dashboard/home`,
      appUrl: `${app}/dashboard/home`,
      aiAgentUrl: `${app}/dashboard/ai-center`,
      aiUnitsUrl: `${app}/dashboard/ai-center`,
      upgradeUrl: `${app}/pricing`,
      workspaceUrl: `${app}/pricing`,
      teamWorkspaceUrl: `${app}/dashboard/team`,
      supportEmail: this.supportEmail(),
    };
    if (unsubscribeUrl) vars.unsubscribeUrl = unsubscribeUrl;
    return vars;
  }

  // Enqueue the 7 onboarding emails. Idempotent per (user, template) via the
  // NOT EXISTS guard + unique index. Also cancels any still-scheduled OLD
  // Free-onboarding rows for this user, so the two sequences never overlap.
  async scheduleOnboardingSequence(
    userId: string,
    email: string,
    lang?: string,
  ): Promise<void> {
    if (!userId || !email) return;
    await this.ensureSchema();
    try {
      await this.db.query(
        `UPDATE email_log SET status = 'canceled'
          WHERE user_id = $1 AND status = 'scheduled'
            AND template IN ('free_welcome','free_plan_value','free_ai','free_team','free_upgrade')`,
        [userId],
      );
      for (const [template, iv] of this.ONBOARDING_PLAN) {
        await this.db.query(
          `INSERT INTO email_log
             (user_id, to_email, template, language, status, scheduled_at, track_token, created_at)
           SELECT $1::uuid, $2::text, $3::text, $4::text, 'scheduled', NOW() + ${iv}, gen_random_uuid(), NOW()
            WHERE NOT EXISTS (
              SELECT 1 FROM email_log
               WHERE user_id = $1::uuid AND template = $3::text
                 AND status IN ('scheduled', 'sending', 'sent'))
           ON CONFLICT DO NOTHING`,
          [userId, email, template, String(lang || 'en').slice(0, 5)],
        );
      }
    } catch (err: any) {
      this.logger.error(`scheduleOnboardingSequence failed: ${err?.message}`);
    }
  }

  // Cron worker: send due onboarding emails. Stops on upgrade-to-paid, marketing
  // opt-out, or a hard bounce; suppresses the Day-12 Team email when the account
  // already owns the Team workspace; one email per user per sweep.
  async sendOnboardingDue(): Promise<void> {
    await this.ensureSchema();
    let due: any[] = [];
    try {
      const { rows } = await this.db.query(
        `SELECT el.id, el.track_token, el.template, el.language, el.to_email, el.user_id,
                u.name, u.payment_status, u.checkout_status, u.email_opt_out,
                u.email_bounced_at, u.email_unsub_token
           FROM email_log el
           JOIN users u ON u.id = el.user_id
          WHERE el.status = 'scheduled'
            AND el.scheduled_at <= NOW()
            AND el.template IN ('onb_welcome','onb_support','onb_ai','onb_invite_team','onb_connect','onb_system','onb_ready','onb_team')
          ORDER BY el.scheduled_at ASC
          LIMIT 200`,
      );
      due = rows;
    } catch (err: any) {
      this.logger.error(`sendOnboardingDue query failed: ${err?.message}`);
      return;
    }

    const seenUsers = new Set<string>();
    for (const r of due) {
      const paid =
        r.payment_status === 'active' ||
        r.payment_status === 'paid' ||
        r.checkout_status === 'paid';
      if (paid || r.email_opt_out || r.email_bounced_at) {
        await this.db.query(
          `UPDATE email_log SET status = 'canceled' WHERE id = $1`,
          [r.id],
        );
        continue;
      }
      // Day-12 Team Workspace email: suppress if the account already holds an
      // active 'team' workspace entitlement. Owners may have users.team_id NULL
      // and own their team via teams.owner_id, so resolve both.
      if (r.template === 'onb_team') {
        try {
          const { rows: ent } = await this.db.query(
            `SELECT 1 FROM workspace_entitlements we
              WHERE we.workspace_id = 'team' AND we.status = 'active'
                AND we.team_id = COALESCE(
                  (SELECT team_id FROM users WHERE id = $1),
                  (SELECT id FROM teams WHERE owner_id = $1 LIMIT 1))
              LIMIT 1`,
            [r.user_id],
          );
          if (ent.length) {
            await this.db.query(
              `UPDATE email_log SET status = 'canceled' WHERE id = $1`,
              [r.id],
            );
            continue;
          }
        } catch {
          /* entitlement check failed — fall through and send (non-fatal) */
        }
      }
      if (seenUsers.has(r.user_id)) continue;

      const unsubTok =
        r.email_unsub_token || (await this.getOrCreateUnsubToken(r.user_id));
      if (!unsubTok) continue;

      const claim = await this.db.query(
        `UPDATE email_log SET status = 'sending'
          WHERE id = $1 AND status = 'scheduled' RETURNING id`,
        [r.id],
      );
      if (!claim.rows.length) continue;
      seenUsers.add(r.user_id);

      const first = r.name ? String(r.name).trim().split(/\s+/)[0] : null;
      const vars = this.onboardingVars(first, this.unsubUrl(unsubTok));
      const rendered = renderTemplate(r.template, r.language, vars);
      const token = r.track_token || crypto.randomUUID();
      const html = this.htmlFor(rendered.html, token);
      const result = await this.deliver({
        to: r.to_email,
        subject: rendered.subject,
        html,
        text: rendered.text,
        token,
      });
      const status = result.ok
        ? 'sent'
        : result.error === 'smtp_not_configured'
          ? 'skipped'
          : 'error';
      await this.db.query(
        `UPDATE email_log
            SET status = $2::text, subject = $3, provider = $4, error = $5, track_token = $6,
                sent_at = CASE WHEN $2::text = 'sent' THEN NOW() ELSE sent_at END
          WHERE id = $1`,
        [
          r.id,
          status,
          rendered.subject,
          result.provider,
          result.ok ? null : result.error?.slice(0, 500),
          token,
        ],
      );
      if (status === 'skipped') {
        await this.db.query(
          `UPDATE email_log SET status = 'scheduled' WHERE id = $1`,
          [r.id],
        );
      }
    }
  }

  // Send all 7 onboarding emails to one address on demand, so the sequence can
  // be reviewed in a real inbox before the automation is switched on. Independent
  // of ONBOARDING_EMAILS_ENABLED and the scheduled queue.
  async sendOnboardingTest(
    to: string,
    language = 'en',
  ): Promise<Array<{ template: TemplateName; sent: boolean; status: string; reason?: string }>> {
    const sequence: TemplateName[] = [
      'onb_welcome',
      'onb_support',
      'onb_ai',
      'onb_invite_team',
      'onb_connect',
      'onb_system',
      'onb_ready',
      'onb_team',
    ];
    const out: Array<{ template: TemplateName; sent: boolean; status: string; reason?: string }> = [];
    for (const template of sequence) {
      const r = await this.sendTestEmail({ to, template, language });
      out.push({ template, sent: r.sent, status: r.status, reason: r.reason });
    }
    return out;
  }

  // ---- welcome ----
  private welcomeVars(name?: string | null): TemplateVars {
    const app = this.appUrl();
    return {
      name,
      ctaUrl: `${app}/sign-in`,
      dashboardUrl: `${app}/dashboard`,
      supportEmail: this.supportEmail(),
    };
  }
  private gettingStartedVars(name?: string | null): TemplateVars {
    return {
      name,
      ctaUrl: this.onboardingUrl(),
      supportEmail: this.supportEmail(),
    };
  }
  private billingEmailVars(name?: string | null): TemplateVars {
    return {
      name,
      ctaUrl: this.billingUrl(),
      supportEmail: this.supportEmail(),
    };
  }

  // Resolve a recipient (email + language + name) by our user id or by the
  // linked Paddle subscription id. Used by the event-driven billing emails.
  private async resolveRecipient(opts: {
    userId?: string | null;
    subId?: string | null;
  }): Promise<{ id: string; email: string; lang: string; name: string } | null> {
    try {
      if (opts.userId) {
        const { rows } = await this.db.query(
          `SELECT id, email, COALESCE(preferred_language, 'en') AS lang, name
             FROM users WHERE id = $1`,
          [opts.userId],
        );
        return rows[0] || null;
      }
      if (opts.subId) {
        const { rows } = await this.db.query(
          `SELECT id, email, COALESCE(preferred_language, 'en') AS lang, name
             FROM users WHERE paddle_subscription_id = $1`,
          [opts.subId],
        );
        return rows[0] || null;
      }
    } catch (err: any) {
      this.logger.error(`resolveRecipient failed: ${err?.message}`);
    }
    return null;
  }

  async sendWelcomeOnceByUserId(userId: string): Promise<SendResult | null> {
    await this.ensureSchema();
    let claim;
    try {
      claim = await this.db.query(
        `UPDATE users SET welcome_email_sent_at = NOW()
          WHERE id = $1 AND welcome_email_sent_at IS NULL
        RETURNING email, COALESCE(preferred_language, 'en') AS lang, name`,
        [userId],
      );
    } catch (err: any) {
      this.logger.error(`welcome claim failed for ${userId}: ${err?.message}`);
      return null;
    }
    if (!claim.rows.length) return null;
    await this.cancelScheduled(userId);
    const { email, lang, name } = claim.rows[0];
    if (!email) return null;
    return this.send({
      to: email,
      userId,
      template: 'welcome',
      language: lang,
      vars: this.welcomeVars(name),
    });
  }

  async sendWelcomeOnceBySubscription(subId: string): Promise<SendResult | null> {
    await this.ensureSchema();
    let claim;
    try {
      claim = await this.db.query(
        `UPDATE users SET welcome_email_sent_at = NOW()
          WHERE paddle_subscription_id = $1 AND welcome_email_sent_at IS NULL
        RETURNING id, email, COALESCE(preferred_language, 'en') AS lang, name`,
        [subId],
      );
    } catch (err: any) {
      this.logger.error(`welcome claim by sub failed: ${err?.message}`);
      return null;
    }
    if (!claim.rows.length) return null;
    const { id, email, lang, name } = claim.rows[0];
    await this.cancelScheduled(id);
    if (!email) return null;
    return this.send({
      to: email,
      userId: id,
      template: 'welcome',
      language: lang,
      vars: this.welcomeVars(name),
    });
  }

  // ---- getting started (once-only, right after the welcome) ----
  async sendGettingStartedOnce(opts: {
    userId?: string | null;
    subId?: string | null;
  }): Promise<SendResult | null> {
    await this.ensureSchema();
    let claim;
    try {
      if (opts.userId) {
        claim = await this.db.query(
          `UPDATE users SET getting_started_email_sent_at = NOW()
            WHERE id = $1 AND getting_started_email_sent_at IS NULL
          RETURNING id, email, COALESCE(preferred_language, 'en') AS lang, name`,
          [opts.userId],
        );
      } else if (opts.subId) {
        claim = await this.db.query(
          `UPDATE users SET getting_started_email_sent_at = NOW()
            WHERE paddle_subscription_id = $1 AND getting_started_email_sent_at IS NULL
          RETURNING id, email, COALESCE(preferred_language, 'en') AS lang, name`,
          [opts.subId],
        );
      } else {
        return null;
      }
    } catch (err: any) {
      this.logger.error(`getting-started claim failed: ${err?.message}`);
      return null;
    }
    if (!claim.rows.length) return null;
    const { id, email, lang, name } = claim.rows[0];
    if (!email) return null;
    return this.send({
      to: email,
      userId: id,
      template: 'getting_started',
      language: lang,
      vars: this.gettingStartedVars(name),
    });
  }

  // ---- billing lifecycle (event-driven; deduped upstream by webhook_events) ----
  async sendPaymentFailed(opts: {
    userId?: string | null;
    subId?: string | null;
  }): Promise<SendResult | null> {
    const r = await this.resolveRecipient(opts);
    if (!r || !r.email) return null;
    return this.send({
      to: r.email,
      userId: r.id,
      template: 'payment_failed',
      language: r.lang,
      vars: this.billingEmailVars(r.name),
    });
  }

  async sendSubscriptionCanceled(opts: {
    userId?: string | null;
    subId?: string | null;
  }): Promise<SendResult | null> {
    const r = await this.resolveRecipient(opts);
    if (!r || !r.email) return null;
    return this.send({
      to: r.email,
      userId: r.id,
      template: 'subscription_canceled',
      language: r.lang,
      vars: this.billingEmailVars(r.name),
    });
  }

  // ---- admin test send (verify any template to any address, no real payment) ----
  // Sends a chosen template with representative sample vars, and logs it like any
  // real send so it shows up in the admin email log. Used by the admin test tool.
  async sendTestEmail(opts: {
    to: string;
    template: TemplateName;
    language?: string;
  }): Promise<SendResult> {
    await this.ensureSchema();
    const name = 'Test';
    let vars: TemplateVars;
    switch (opts.template) {
      case 'welcome':
        vars = this.welcomeVars(name);
        break;
      case 'getting_started':
        vars = this.gettingStartedVars(name);
        break;
      case 'payment_failed':
      case 'subscription_canceled':
        vars = this.billingEmailVars(name);
        break;
      case 'free_welcome':
      case 'free_plan_value':
      case 'free_ai':
      case 'free_team':
      case 'free_upgrade':
        // Same vars the live sequence uses (deep-linked CTA, first name, real AI
        // allowance for free_ai). A sample unsubscribe token renders the footer
        // link; it isn't a real subscriber token, so clicking it just reports an
        // invalid link, which is correct for a test recipient.
        vars = this.freeOnboardingVars(
          opts.template,
          name,
          this.unsubUrl('test-sample'),
        );
        break;
      case 'onb_welcome':
      case 'onb_support':
      case 'onb_ai':
      case 'onb_invite_team':
      case 'onb_connect':
      case 'onb_system':
      case 'onb_ready':
      case 'onb_team':
        // Same vars the live sequence uses (deep-linked CTAs, first name, support
        // + a sample unsubscribe token that reports an invalid link if clicked).
        vars = this.onboardingVars(name, this.unsubUrl('test-sample'));
        break;
      default:
        // abandoned_1 / abandoned_2 / abandoned_3
        vars = { name, ctaUrl: this.continueUrl() };
        if (opts.template === 'abandoned_2') {
          vars.editorialUrl = this.editorialUrl(opts.language || 'en');
        }
    }
    return this.send({
      to: opts.to,
      template: opts.template,
      language: opts.language,
      vars,
    });
  }

  // Send all 5 Free-onboarding emails to one address on demand, so the sequence
  // can be reviewed in a real inbox before the automation is switched on. This
  // is independent of FREE_ONBOARDING_EMAILS_ENABLED and the scheduled queue.
  async sendFreeOnboardingTest(
    to: string,
    language = 'en',
  ): Promise<Array<{ template: TemplateName; sent: boolean; status: string; reason?: string }>> {
    const sequence: TemplateName[] = [
      'free_welcome',
      'free_plan_value',
      'free_ai',
      'free_team',
      'free_upgrade',
    ];
    const out: Array<{ template: TemplateName; sent: boolean; status: string; reason?: string }> = [];
    for (const template of sequence) {
      const r = await this.sendTestEmail({ to, template, language });
      out.push({ template, sent: r.sent, status: r.status, reason: r.reason });
    }
    return out;
  }

  // ---- engagement tracking ----
  async recordOpen(token: string): Promise<void> {
    try {
      await this.db.query(
        `UPDATE email_log SET opened_at = COALESCE(opened_at, NOW()) WHERE track_token = $1`,
        [token],
      );
    } catch (err: any) {
      this.logger.error(`recordOpen failed: ${err?.message}`);
    }
  }

  async recordClick(token: string): Promise<void> {
    try {
      await this.db.query(
        `UPDATE email_log
            SET clicked_at = COALESCE(clicked_at, NOW()),
                opened_at = COALESCE(opened_at, NOW())
          WHERE track_token = $1`,
        [token],
      );
    } catch (err: any) {
      this.logger.error(`recordClick failed: ${err?.message}`);
    }
  }

  // SendGrid Event Webhook: array of events, each carrying our custom_args.token.
  async recordSendgridEvents(events: any[]): Promise<void> {
    if (!Array.isArray(events)) return;
    await this.ensureSchema();
    for (const ev of events) {
      const token = ev?.token || ev?.custom_args?.token;
      if (!token) continue;
      try {
        if (ev.event === 'delivered') {
          await this.db.query(
            `UPDATE email_log SET delivered_at = COALESCE(delivered_at, NOW()) WHERE track_token = $1`,
            [token],
          );
        } else if (ev.event === 'open') {
          await this.db.query(
            `UPDATE email_log SET opened_at = COALESCE(opened_at, NOW()),
                    delivered_at = COALESCE(delivered_at, NOW()) WHERE track_token = $1`,
            [token],
          );
        } else if (ev.event === 'click') {
          await this.db.query(
            `UPDATE email_log SET clicked_at = COALESCE(clicked_at, NOW()),
                    opened_at = COALESCE(opened_at, NOW()),
                    delivered_at = COALESCE(delivered_at, NOW()) WHERE track_token = $1`,
            [token],
          );
        } else if (ev.event === 'bounce' || ev.event === 'dropped') {
          await this.db.query(
            `UPDATE email_log SET status = 'error', error = $2 WHERE track_token = $1`,
            [token, String(ev.event)],
          );
          // Suppress future lifecycle mail to a hard-bouncing address.
          await this.db.query(
            `UPDATE users u SET email_bounced_at = COALESCE(email_bounced_at, NOW())
               FROM email_log el WHERE el.track_token = $1 AND u.id = el.user_id`,
            [token],
          );
        } else if (
          ev.event === 'unsubscribe' ||
          ev.event === 'group_unsubscribe' ||
          ev.event === 'spamreport'
        ) {
          // Honor SendGrid-side unsubscribe / spam report as a marketing opt-out.
          await this.db.query(
            `UPDATE users u
                SET email_opt_out = true,
                    email_opt_out_at = COALESCE(email_opt_out_at, NOW())
               FROM email_log el WHERE el.track_token = $1 AND u.id = el.user_id`,
            [token],
          );
        }
      } catch (err: any) {
        this.logger.error(`sendgrid event failed: ${err?.message}`);
      }
    }
  }

  // Recent delivery log for the admin tracking view.
  async recentLog(limit = 100): Promise<any[]> {
    await this.ensureSchema();
    const n = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const { rows } = await this.db.query(
      `SELECT id, user_id, to_email, template, language, subject, status, error,
              provider, scheduled_at, sent_at, delivered_at, opened_at, clicked_at, created_at
         FROM email_log
        ORDER BY created_at DESC
        LIMIT $1`,
      [n],
    );
    return rows;
  }

  // Scoped log read for the key-guarded onboarding test endpoint: returns ONLY
  // the onboarding rows for one specific recipient, so the test tool never
  // exposes any other customer's mail.
  async onboardingTestLog(toEmail: string, limit = 20): Promise<any[]> {
    await this.ensureSchema();
    const n = Math.min(Math.max(Number(limit) || 20, 1), 50);
    try {
      const { rows } = await this.db.query(
        `SELECT template, language, subject, status, error, provider,
                sent_at, created_at
           FROM email_log
          WHERE to_email = $1
            AND template IN ('onb_welcome','onb_support','onb_ai','onb_invite_team','onb_connect','onb_system','onb_ready','onb_team')
          ORDER BY created_at DESC
          LIMIT $2`,
        [toEmail, n],
      );
      return rows;
    } catch {
      return [];
    }
  }

  // Bulk-specific schema, self-healing INDEPENDENTLY of the big shared
  // ensureSchema() block (which can abort partway on an unrelated statement and
  // never reach these — that is what 500'd the first live bulk send). Each
  // statement is guarded so one failure can't block the rest. All idempotent.
  private async ensureBulkSchema(): Promise<void> {
    if (this.bulkSchemaReady) return;
    const run = async (sql: string) => {
      try {
        await this.db.query(sql);
      } catch (err: any) {
        this.logger.error(`bulk schema stmt failed: ${err?.message}`);
      }
    };
    await run(`ALTER TABLE email_log ADD COLUMN IF NOT EXISTS send_type VARCHAR(16) NOT NULL DEFAULT 'auto'`);
    await run(`ALTER TABLE email_log ADD COLUMN IF NOT EXISTS campaign_id UUID`);
    await run(`ALTER TABLE email_log ADD COLUMN IF NOT EXISTS message_id TEXT`);
    await run(`
      CREATE TABLE IF NOT EXISTS email_campaigns (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        template VARCHAR(64) NOT NULL,
        subject TEXT,
        created_by UUID,
        client_token TEXT,
        status VARCHAR(16) NOT NULL DEFAULT 'queued',
        total_selected INT NOT NULL DEFAULT 0,
        total_eligible INT NOT NULL DEFAULT 0,
        total_suppressed INT NOT NULL DEFAULT 0,
        total_invalid INT NOT NULL DEFAULT 0,
        total_queued INT NOT NULL DEFAULT 0,
        lang_en INT NOT NULL DEFAULT 0,
        lang_es INT NOT NULL DEFAULT 0,
        lang_pt INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    // The admin-selected campaign language (en/es/pt). When set, EVERY recipient
    // gets this language — the whole point of the language selector.
    await run(
      `ALTER TABLE email_campaigns ADD COLUMN IF NOT EXISTS send_language VARCHAR(5)`,
    );
    // Custom (admin-written) campaign: the subject + full HTML body are stored on
    // the campaign itself (email_log has no body column), and the worker sends that
    // instead of rendering a catalog template.
    await run(
      `ALTER TABLE email_campaigns ADD COLUMN IF NOT EXISTS is_custom BOOLEAN NOT NULL DEFAULT false`,
    );
    await run(`ALTER TABLE email_campaigns ADD COLUMN IF NOT EXISTS custom_html TEXT`);
    await run(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_email_campaigns_client_token
         ON email_campaigns(client_token) WHERE client_token IS NOT NULL`,
    );
    await run(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_email_log_campaign_uniq
         ON email_log(campaign_id, user_id) WHERE campaign_id IS NOT NULL`,
    );
    this.bulkSchemaReady = true;
  }

  // ---- bulk email campaigns (admin-triggered "Send Bulk Email") ----
  // Reuses the SAME engine as single/auto sends: per-recipient language routing
  // + English fallback (renderTemplate), personalization (buildVarsForTemplate),
  // suppression (email_opt_out/email_bounced_at), unsubscribe footer, tracking
  // and email_log logging. Recipients are queued as `status='queued'` rows with
  // send_type='bulk' and delivered by a cron worker in safe batches, so the admin
  // request never waits. `status='queued'` is intentionally NOT 'scheduled', so
  // none of the automated-sequence sweeps (which select status='scheduled') can
  // ever pick up a bulk row — the two systems stay fully isolated.

  private normalizeLangCode(lang: any): 'en' | 'es' | 'pt' {
    const l = String(lang || 'en').slice(0, 2).toLowerCase();
    return l === 'es' || l === 'pt' ? l : 'en';
  }

  // Fetch + categorize selected recipients WITHOUT sending (powers the confirm
  // screen). eligible = deliverable; suppressed = opted-out/bounced; invalid =
  // missing/invalid email or no account.
  async estimateBulkCampaign(
    userIds: string[],
  ): Promise<{
    selected: number;
    eligible: number;
    suppressed: number;
    invalid: number;
    languages: { en: number; es: number; pt: number };
  }> {
    await this.ensureBulkSchema();
    const ids = Array.from(
      new Set((userIds || []).map((s) => String(s || '').trim()).filter(Boolean)),
    ).slice(0, 5000);
    const summary = {
      selected: ids.length,
      eligible: 0,
      suppressed: 0,
      invalid: 0,
      languages: { en: 0, es: 0, pt: 0 },
    };
    if (!ids.length) return summary;
    const { rows } = await this.db.query(
      `SELECT id, email, COALESCE(preferred_language,'en') AS lang,
              email_opt_out, email_bounced_at, deleted_at
         FROM users WHERE id = ANY($1::uuid[])`,
      [ids],
    );
    const byId = new Map<string, any>(rows.map((r: any) => [String(r.id), r]));
    const emailRe = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
    for (const id of ids) {
      const u = byId.get(id);
      if (!u || u.deleted_at || !u.email || !emailRe.test(String(u.email))) {
        summary.invalid += 1;
        continue;
      }
      if (u.email_opt_out || u.email_bounced_at) {
        summary.suppressed += 1;
        continue;
      }
      summary.eligible += 1;
      summary.languages[this.normalizeLangCode(u.lang)] += 1;
    }
    return summary;
  }

  // Create the campaign + queue eligible recipients. Idempotent on clientToken
  // (a double-click / retry returns the existing campaign, never re-queues).
  async createBulkCampaign(opts: {
    template: TemplateName;
    userIds: string[];
    adminId?: string | null;
    clientToken?: string | null;
    // Admin-selected campaign language. When set, ALL recipients receive this
    // language version (no per-recipient fallback). Required by the controller.
    language?: string | null;
    // CUSTOM (admin-written) campaign: the exact subject + body HTML the admin
    // composed. When present, the worker sends this to every recipient instead of
    // rendering a catalog template (template is stored as '__custom__').
    isCustom?: boolean;
    customSubject?: string | null;
    customHtml?: string | null;
  }): Promise<{
    ok: boolean;
    campaignId?: string;
    duplicate?: boolean;
    selected: number;
    eligible: number;
    suppressed: number;
    invalid: number;
    queued: number;
    languages: { en: number; es: number; pt: number };
    sendLanguage?: 'en' | 'es' | 'pt' | null;
  }> {
    await this.ensureBulkSchema();
    const clientToken = String(opts.clientToken || '').trim() || null;
    // The one language the whole campaign is sent in (null keeps the legacy
    // per-recipient behavior, but the controller always supplies a value).
    const sendLanguage: 'en' | 'es' | 'pt' | null = opts.language
      ? this.normalizeLangCode(opts.language)
      : null;

    // Idempotency: an existing campaign for this token is a TRUE duplicate only if
    // it already has recipient rows. A campaign row with ZERO recipients is a
    // previous FAILED attempt (e.g. the earlier ON CONFLICT error created the
    // campaign row before queuing threw) — remove it so this retry recreates and
    // queues cleanly instead of returning a no-op empty duplicate.
    const existingByToken = async () => {
      const dup = await this.db.query(
        `SELECT ec.id, ec.total_selected, ec.total_eligible, ec.total_suppressed,
                ec.total_invalid, ec.total_queued, ec.lang_en, ec.lang_es, ec.lang_pt,
                ec.send_language,
                (SELECT COUNT(*)::int FROM email_log el WHERE el.campaign_id = ec.id) AS recipients
           FROM email_campaigns ec WHERE ec.client_token = $1 LIMIT 1`,
        [clientToken],
      );
      if (!dup.rows.length) return null;
      const c = dup.rows[0];
      if (Number(c.recipients) === 0) {
        // Empty/failed campaign — free the token so the insert below can proceed.
        await this.db
          .query(`DELETE FROM email_campaigns WHERE id = $1`, [c.id])
          .catch(() => {});
        return null;
      }
      return {
        ok: true as const,
        duplicate: true,
        campaignId: c.id,
        selected: c.total_selected,
        eligible: c.total_eligible,
        suppressed: c.total_suppressed,
        invalid: c.total_invalid,
        queued: c.total_queued,
        languages: { en: c.lang_en, es: c.lang_es, pt: c.lang_pt },
        sendLanguage: (c.send_language || null) as 'en' | 'es' | 'pt' | null,
      };
    };

    if (clientToken) {
      const dup = await existingByToken();
      if (dup) return dup;
    }

    const ids = Array.from(
      new Set((opts.userIds || []).map((s) => String(s || '').trim()).filter(Boolean)),
    ).slice(0, 5000);
    const { rows } = await this.db.query(
      `SELECT id, email, COALESCE(preferred_language,'en') AS lang,
              email_opt_out, email_bounced_at, deleted_at
         FROM users WHERE id = ANY($1::uuid[])`,
      [ids],
    );
    const byId = new Map<string, any>(rows.map((r: any) => [String(r.id), r]));
    const emailRe = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
    const eligible: Array<{ id: string; email: string; lang: 'en' | 'es' | 'pt' }> = [];
    const langs = { en: 0, es: 0, pt: 0 };
    let suppressed = 0;
    let invalid = 0;
    for (const id of ids) {
      const u = byId.get(id);
      if (!u || u.deleted_at || !u.email || !emailRe.test(String(u.email))) {
        invalid += 1;
        continue;
      }
      if (u.email_opt_out || u.email_bounced_at) {
        suppressed += 1;
        continue;
      }
      const lang = this.normalizeLangCode(u.lang);
      langs[lang] += 1;
      eligible.push({ id, email: String(u.email), lang });
    }

    let campaignId: string;
    try {
      const ins = await this.db.query(
        `INSERT INTO email_campaigns
           (template, subject, created_by, client_token, status,
            total_selected, total_eligible, total_suppressed, total_invalid,
            total_queued, lang_en, lang_es, lang_pt, send_language,
            is_custom, custom_html)
         VALUES ($1,$2,$3,$4,'queued',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING id`,
        [
          opts.template,
          opts.isCustom ? String(opts.customSubject || '').slice(0, 998) : null,
          opts.adminId || null,
          clientToken,
          ids.length,
          eligible.length,
          suppressed,
          invalid,
          eligible.length,
          langs.en,
          langs.es,
          langs.pt,
          sendLanguage,
          !!opts.isCustom,
          opts.isCustom ? String(opts.customHtml || '') : null,
        ],
      );
      campaignId = ins.rows[0].id;
    } catch (e: any) {
      // Unique client_token race: another request created it first — return it.
      if (clientToken) {
        const dup = await existingByToken();
        if (dup) return dup;
      }
      throw e;
    }

    // Queue eligible recipients as 'queued' bulk rows (idempotent per campaign+user).
    // The uniqueness index is PARTIAL (WHERE campaign_id IS NOT NULL), so the
    // ON CONFLICT target MUST restate that predicate or Postgres can't infer it
    // ("no unique or exclusion constraint matching the ON CONFLICT specification").
    for (const r of eligible) {
      // Queue in the admin-selected campaign language (falls back to the
      // recipient's own language only if no campaign language was supplied).
      const queueLang = sendLanguage || r.lang;
      await this.db.query(
        `INSERT INTO email_log
           (user_id, to_email, template, language, status, send_type,
            campaign_id, sent_by_admin_id, scheduled_at, track_token, created_at)
         VALUES ($1,$2,$3,$4,'queued','bulk',$5,$6,NOW(),gen_random_uuid(),NOW())
         ON CONFLICT (campaign_id, user_id) WHERE campaign_id IS NOT NULL DO NOTHING`,
        [r.id, r.email, opts.template, queueLang, campaignId, opts.adminId || null],
      );
    }

    return {
      ok: true,
      campaignId,
      selected: ids.length,
      eligible: eligible.length,
      suppressed,
      invalid,
      queued: eligible.length,
      languages: langs,
      sendLanguage,
    };
  }

  // Cron worker: deliver due bulk recipients in safe batches. Re-checks live
  // suppression before each send; a failed recipient never affects the others,
  // and an already-sent row is never resent (status transitions guard it).
  async sendBulkDue(): Promise<void> {
    await this.ensureBulkSchema();
    const BATCH = 150;
    let rows: any[];
    try {
      const res = await this.db.query(
        `SELECT el.id, el.track_token, el.template, el.language, el.to_email,
                el.user_id, el.campaign_id, u.name, u.email_opt_out, u.email_bounced_at,
                ec.is_custom, ec.subject AS campaign_subject, ec.custom_html
           FROM email_log el
           JOIN users u ON u.id = el.user_id
           LEFT JOIN email_campaigns ec ON ec.id = el.campaign_id
          WHERE el.status = 'queued' AND el.send_type = 'bulk'
            AND el.scheduled_at <= NOW()
          ORDER BY el.scheduled_at ASC
          LIMIT ${BATCH}`,
      );
      rows = res.rows;
    } catch (err: any) {
      this.logger.error(`bulk sweep query failed: ${err?.message}`);
      return;
    }
    if (!rows.length) return;

    for (const r of rows) {
      // Suppression re-check at send time (opt-out/bounce may have changed).
      if (r.email_opt_out || r.email_bounced_at) {
        await this.db.query(
          `UPDATE email_log SET status = 'canceled', error = 'suppressed'
            WHERE id = $1 AND status = 'queued'`,
          [r.id],
        );
        continue;
      }
      // Claim the row so a concurrent tick can't double-send.
      const claim = await this.db.query(
        `UPDATE email_log SET status = 'sending'
          WHERE id = $1 AND status = 'queued' RETURNING id`,
        [r.id],
      );
      if (!claim.rows.length) continue;

      try {
        const user = {
          id: r.user_id,
          email: r.to_email,
          lang: r.language,
          name: r.name,
        };
        const token = r.track_token || crypto.randomUUID();
        let subject: string;
        let bodyHtml: string;
        let textFallback: string;
        if (r.is_custom) {
          // CUSTOM campaign: the admin wrote the exact subject + body. Send it as
          // authored, wrapped in the responsive shell with this recipient's own
          // unsubscribe link so the blast stays compliant.
          const unsub = await this.unsubscribeUrlForUser(r.user_id);
          subject = String(r.campaign_subject || '').trim() || 'A message from Cortexa';
          bodyHtml = this.wrapCustomEmail(String(r.custom_html || ''), {
            unsubscribeUrl: unsub,
          });
          textFallback = bodyHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        } else {
          const vars = await this.buildVarsForTemplate(r.template, user);
          const rendered = renderTemplate(r.template, r.language, vars);
          subject = rendered.subject;
          bodyHtml = rendered.html;
          textFallback = rendered.text;
        }
        const html = this.htmlFor(bodyHtml, token);
        const result = await this.deliver({
          to: r.to_email,
          subject,
          html,
          text: textFallback,
          token,
        });
        const status = result.ok
          ? 'sent'
          : result.error === 'smtp_not_configured'
            ? 'skipped'
            : 'error';
        // PRIMARY status write — deliberately WITHOUT message_id, so a logging
        // column issue can never flip an email SendGrid actually accepted into a
        // false 'error' (which would risk a duplicate on retry). sent_at is
        // precomputed and passed as its own parameter: reusing $2 in both
        // `status = $2` and a `CASE WHEN $2::text = 'sent'` made Postgres deduce
        // inconsistent types for $2 and throw ("inconsistent types deduced for
        // parameter $2"), which is exactly what failed the live delivery step.
        const sentAt = result.ok ? new Date() : null;
        await this.db.query(
          `UPDATE email_log
              SET status = $2, subject = $3, provider = $4, error = $5,
                  track_token = $6, sent_at = COALESCE($7::timestamptz, sent_at)
            WHERE id = $1`,
          [
            r.id,
            status,
            subject,
            result.provider,
            result.ok ? null : String(result.error || '').slice(0, 500),
            token,
            sentAt,
          ],
        );
        // Best-effort message id (never affects the recorded status).
        if (result.messageId) {
          await this.db
            .query(`UPDATE email_log SET message_id = $2 WHERE id = $1`, [
              r.id,
              result.messageId,
            ])
            .catch(() => {});
        }
      } catch (err: any) {
        await this.db.query(
          `UPDATE email_log SET status = 'error', error = $2 WHERE id = $1`,
          [r.id, String(err?.message || 'send failed').slice(0, 500)],
        );
      }
    }

    // Mark campaigns complete once no queued/sending rows remain.
    try {
      await this.db.query(
        `UPDATE email_campaigns c SET status = 'completed'
          WHERE c.status <> 'completed'
            AND NOT EXISTS (
              SELECT 1 FROM email_log el
               WHERE el.campaign_id = c.id
                 AND el.status IN ('queued','sending')
            )`,
      );
    } catch {
      /* best-effort */
    }
  }

  // Campaign status + live sent/failed counts for the admin result view.
  async getBulkCampaign(id: string): Promise<any> {
    await this.ensureBulkSchema();
    const { rows } = await this.db.query(
      `SELECT id, template, subject, created_by, status, created_at,
              total_selected, total_eligible, total_suppressed, total_invalid,
              total_queued, lang_en, lang_es, lang_pt, send_language
         FROM email_campaigns WHERE id = $1 LIMIT 1`,
      [id],
    );
    if (!rows.length) return null;
    const c = rows[0];
    const { rows: agg } = await this.db.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
         COUNT(*) FILTER (WHERE status = 'error')::int AS failed,
         COUNT(*) FILTER (WHERE status = 'skipped')::int AS skipped,
         COUNT(*) FILTER (WHERE status IN ('queued','sending'))::int AS pending,
         COUNT(*) FILTER (WHERE status = 'canceled')::int AS canceled
       FROM email_log WHERE campaign_id = $1`,
      [id],
    );
    // Surface the actual per-recipient failure reasons (distinct, capped) so the
    // exact provider error is visible in the UI without needing DB/log access.
    const { rows: errs } = await this.db.query(
      `SELECT error, COUNT(*)::int AS n
         FROM email_log
        WHERE campaign_id = $1 AND status = 'error' AND error IS NOT NULL
        GROUP BY error ORDER BY n DESC LIMIT 5`,
      [id],
    );
    return {
      ...c,
      progress: agg[0],
      errors: errs.map((e: any) => ({ reason: e.error, count: e.n })),
    };
  }

  async listBulkCampaigns(limit = 25): Promise<any[]> {
    await this.ensureBulkSchema();
    const n = Math.min(Math.max(Number(limit) || 25, 1), 100);
    const { rows } = await this.db.query(
      `SELECT id, template, subject, created_by, status, created_at,
              total_selected, total_eligible, total_suppressed, total_invalid, total_queued
         FROM email_campaigns ORDER BY created_at DESC LIMIT $1`,
      [n],
    );
    return rows;
  }

  // Audit: EVERY email Cortexa recorded for one address — which template, which
  // system (auto sequence / manual / bulk campaign), status, when, and campaign
  // id. This is the source of truth for "why did this person get N emails": it
  // separates the automated onboarding drip (send_type='auto') from bulk
  // campaigns (send_type='bulk') so nothing is guessed. Read-only.
  async emailHistoryForAddress(email: string): Promise<any> {
    await this.ensureSchema();
    const e = String(email || '').trim().toLowerCase();
    if (!e) return { ok: false, error: 'An email address is required.' };
    const { rows: tot } = await this.db.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
              COUNT(*) FILTER (WHERE send_type = 'bulk')::int AS bulk,
              COUNT(*) FILTER (WHERE send_type = 'auto')::int AS auto,
              COUNT(*) FILTER (WHERE send_type = 'manual')::int AS manual
         FROM email_log WHERE LOWER(to_email) = $1`,
      [e],
    );
    const { rows: breakdown } = await this.db.query(
      `SELECT send_type, template,
              COUNT(*)::int AS n,
              COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
              MAX(COALESCE(sent_at, created_at)) AS last_at
         FROM email_log WHERE LOWER(to_email) = $1
         GROUP BY send_type, template
         ORDER BY last_at DESC`,
      [e],
    );
    const { rows: recent } = await this.db.query(
      `SELECT template, send_type, status, campaign_id, provider,
              COALESCE(sent_at, created_at) AS at
         FROM email_log WHERE LOWER(to_email) = $1
         ORDER BY COALESCE(sent_at, created_at) DESC LIMIT 80`,
      [e],
    );
    return {
      ok: true,
      email: e,
      totals: tot[0] || { total: 0, sent: 0, bulk: 0, auto: 0, manual: 0 },
      breakdown,
      recent,
    };
  }

  // Full send audit for a single calendar day (UTC): totals, per-template,
  // per-send_type, per-recipient distribution, the heaviest recipients, and how
  // many EXISTING customers (registered before that day) received more than one
  // email that day — the signature of a backfill/replay vs isolated test sends.
  // Read-only; answers "what happened on Aug 20 across the whole customer base".
  async emailSendAudit(dateStr: string): Promise<any> {
    await this.ensureSchema();
    const d = String(dateStr || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      return { ok: false, error: 'Provide the date as YYYY-MM-DD.' };
    }
    const range = `COALESCE(sent_at, created_at) >= $1::date
                   AND COALESCE(sent_at, created_at) < ($1::date + INTERVAL '1 day')`;
    const totals = await this.db.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(DISTINCT LOWER(to_email))::int AS recipients,
              COUNT(*) FILTER (WHERE send_type = 'auto')::int AS auto,
              COUNT(*) FILTER (WHERE send_type = 'bulk')::int AS bulk,
              COUNT(*) FILTER (WHERE send_type = 'manual')::int AS manual,
              COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
              COUNT(*) FILTER (WHERE status = 'error')::int AS error
         FROM email_log WHERE ${range}`,
      [d],
    );
    const perTemplate = await this.db.query(
      `SELECT template, send_type, COUNT(*)::int AS n
         FROM email_log WHERE ${range}
         GROUP BY template, send_type ORDER BY n DESC`,
      [d],
    );
    const perRecipient = await this.db.query(
      `SELECT LOWER(to_email) AS email, COUNT(*)::int AS n
         FROM email_log WHERE ${range}
         GROUP BY LOWER(to_email)`,
      [d],
    );
    const bucket: Record<string, number> = {
      '1': 0,
      '2-5': 0,
      '6-10': 0,
      '11-20': 0,
      '20+': 0,
    };
    let maxPerRecipient = 0;
    for (const r of perRecipient.rows) {
      const n = r.n;
      if (n > maxPerRecipient) maxPerRecipient = n;
      if (n >= 21) bucket['20+'] += 1;
      else if (n >= 11) bucket['11-20'] += 1;
      else if (n >= 6) bucket['6-10'] += 1;
      else if (n >= 2) bucket['2-5'] += 1;
      else bucket['1'] += 1;
    }
    const topRecipients = [...perRecipient.rows]
      .sort((a, b) => b.n - a.n)
      .slice(0, 20);
    // Existing customers (registered BEFORE that day) who received >1 email that
    // day — the key "did onboarding backfill old customers" signal.
    // NOTE: this query joins users, so the date filter MUST qualify the columns
    // (email_log AND users both have created_at → unqualified is ambiguous).
    const oldMultiple = await this.db.query(
      `SELECT COUNT(*)::int AS n FROM (
         SELECT el.user_id
           FROM email_log el JOIN users u ON u.id = el.user_id
          WHERE COALESCE(el.sent_at, el.created_at) >= $1::date
            AND COALESCE(el.sent_at, el.created_at) < ($1::date + INTERVAL '1 day')
            AND COALESCE(u.registered_at, u.created_at) < $1::date
          GROUP BY el.user_id HAVING COUNT(*) > 1
       ) t`,
      [d],
    );
    return {
      ok: true,
      date: d,
      totals: totals.rows[0],
      maxPerRecipient,
      distribution: bucket,
      perTemplate: perTemplate.rows,
      topRecipients,
      oldCustomersWithMultiple: oldMultiple.rows[0]?.n ?? 0,
    };
  }

  // ---- manual (admin) single-customer send: dropdown of production templates ----
  // Builds the right TemplateVars for ANY catalog template, reusing the exact
  // same builders the automatic emails use (same copy, same personalization).
  private async buildVarsForTemplate(
    template: TemplateName,
    user: { id: string; email: string; lang: string; name: string },
  ): Promise<TemplateVars> {
    const name = user.name;
    const first = name ? String(name).trim().split(/\s+/)[0] : null;
    if (template === 'checkout_recovery') {
      return this.checkoutRecoveryVars(user);
    }
    if (template === 'ai_credits_out') {
      // Reuse the exact vars the automatic sequence uses: CTA deep-links to the
      // in-app AI-Unit purchase popup, real support email, per-user unsubscribe.
      const tok = await this.getOrCreateUnsubToken(user.id);
      return this.aiCreditsVars(first, tok ? this.unsubUrl(tok) : null);
    }
    if (template === 'promo_business_257') {
      // Broadcast promo: the CTA opens the $257 Business promotional checkout.
      // A real per-recipient unsubscribe token when we have a user id (send),
      // a generic opt-out link for the no-recipient preview.
      const tok = user.id ? await this.getOrCreateUnsubToken(user.id) : null;
      const promoUrl =
        this.config.get('PROMO_BUSINESS_257_CTA_URL') ||
        `${this.appUrl()}/checkout-business-offer`;
      return {
        name,
        ctaUrl: promoUrl,
        promoCheckoutUrl: promoUrl,
        supportEmail: this.supportEmail(),
        unsubscribeUrl: tok ? this.unsubUrl(tok) : `${this.appUrl()}/unsubscribe`,
      };
    }
    if (template.startsWith('onb_')) {
      const tok = await this.getOrCreateUnsubToken(user.id);
      return this.onboardingVars(first, tok ? this.unsubUrl(tok) : null);
    }
    if (template.startsWith('free_')) {
      const tok = await this.getOrCreateUnsubToken(user.id);
      return this.freeOnboardingVars(
        template,
        name,
        tok ? this.unsubUrl(tok) : null,
      );
    }
    switch (template) {
      case 'welcome':
        return this.welcomeVars(name);
      case 'getting_started':
        return this.gettingStartedVars(name);
      case 'payment_failed':
      case 'subscription_canceled':
        return this.billingEmailVars(name);
      case 'abandoned_1':
      case 'abandoned_2':
      case 'abandoned_3': {
        const vars: TemplateVars = { name, ctaUrl: this.continueUrl() };
        if (template === 'abandoned_2') {
          vars.editorialUrl = this.editorialUrl(user.lang);
        }
        return vars;
      }
      default:
        return { name, ctaUrl: this.appUrl() };
    }
  }

  // Render a template for one customer in THEIR language, using their real first
  // name — for the admin preview. No send, no log, no state change.
  async previewCustomerEmail(
    userId: string,
    template: TemplateName,
  ): Promise<{
    ok: boolean;
    error?: string;
    customerName?: string | null;
    email?: string;
    template?: TemplateName;
    language?: string;
    subject?: string;
    html?: string;
  }> {
    await this.ensureSchema();
    const user = await this.resolveRecipient({ userId });
    if (!user || !user.email) {
      return { ok: false, error: 'Customer not found or has no email address.' };
    }
    const vars = await this.buildVarsForTemplate(template, user);
    const rendered = renderTemplate(template, user.lang, vars);
    return {
      ok: true,
      customerName: user.name || null,
      email: user.email,
      template,
      language: String(user.lang || 'en').slice(0, 2).toLowerCase(),
      subject: rendered.subject,
      html: rendered.html,
    };
  }

  // Render a BULK template in the ADMIN-SELECTED language (not the recipient's) so
  // the preview is EXACTLY what every recipient will receive. Uses a real sample
  // recipient's first name when a userId is given, otherwise a neutral sample —
  // so the preview always works even before any recipient is resolved. No send,
  // no log, no state change. This never touches the single-customer preview.
  async previewBulkTemplate(opts: {
    template: TemplateName;
    language: 'en' | 'es' | 'pt';
    userId?: string | null;
  }): Promise<{
    ok: boolean;
    error?: string;
    template?: TemplateName;
    language?: string;
    subject?: string;
    html?: string;
  }> {
    await this.ensureSchema();
    const lang = this.normalizeLangCode(opts.language);
    let sample: { id: string; email: string; lang: string; name: string } | null =
      null;
    if (opts.userId) {
      sample = await this.resolveRecipient({ userId: opts.userId });
    }
    // Force the SELECTED language regardless of the sample's own preference.
    const user = sample
      ? { ...sample, lang }
      : { id: '', email: 'preview@cortexaaicrm.com', lang, name: '' };
    const vars = await this.buildVarsForTemplate(opts.template, user);
    const rendered = renderTemplate(opts.template, lang, vars);
    return {
      ok: true,
      template: opts.template,
      language: lang,
      subject: rendered.subject,
      html: rendered.html,
    };
  }

  // Send ONE template email to ONE customer, in their language, through the same
  // SendGrid pipeline. Logged as a MANUAL send (send_type='manual' + admin id).
  // Never touches lifecycle columns or the scheduled sequence, so it cannot alter
  // the customer's automatic onboarding. Guarded against accidental double sends.
  async sendManualToCustomer(opts: {
    userId: string;
    template: TemplateName;
    adminId?: string | null;
    idempotencyKey?: string | null;
  }): Promise<{
    ok: boolean;
    status: 'sent' | 'skipped' | 'error' | 'duplicate' | 'not_found';
    reason?: string;
    subject?: string;
    to?: string;
    language?: string;
    template?: TemplateName;
  }> {
    await this.ensureSchema();
    const user = await this.resolveRecipient({ userId: opts.userId });
    if (!user || !user.email) {
      return {
        ok: false,
        status: 'not_found',
        reason: 'Customer not found or has no email address.',
      };
    }
    // Double-send protection: same idempotency key already used, OR the same
    // template was manually sent to this customer within the last 60 seconds.
    if (opts.idempotencyKey) {
      const dup = await this.db.query(
        `SELECT 1 FROM email_log WHERE manual_idempotency_key = $1 LIMIT 1`,
        [opts.idempotencyKey],
      );
      if (dup.rows.length) {
        return {
          ok: false,
          status: 'duplicate',
          reason: 'This email was already sent (duplicate request ignored).',
        };
      }
    }
    const recent = await this.db.query(
      `SELECT 1 FROM email_log
        WHERE user_id = $1 AND template = $2 AND send_type = 'manual' AND status = 'sent'
          AND created_at > NOW() - INTERVAL '60 seconds' LIMIT 1`,
      [user.id, opts.template],
    );
    if (recent.rows.length) {
      return {
        ok: false,
        status: 'duplicate',
        reason: 'The same email was just sent to this customer moments ago.',
      };
    }

    const vars = await this.buildVarsForTemplate(opts.template, user);
    const token = crypto.randomUUID();
    const rendered = renderTemplate(opts.template, user.lang, vars);
    const html = this.htmlFor(rendered.html, token);
    const result = await this.deliver({
      to: user.email,
      subject: rendered.subject,
      html,
      text: rendered.text,
      token,
    });
    const status: 'sent' | 'skipped' | 'error' = result.ok
      ? 'sent'
      : result.error === 'smtp_not_configured'
        ? 'skipped'
        : 'error';

    try {
      await this.db.query(
        `INSERT INTO email_log
           (user_id, to_email, template, language, subject, status, error, provider,
            track_token, sent_at, send_type, sent_by_admin_id, manual_idempotency_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'manual',$11,$12)`,
        [
          user.id,
          user.email,
          opts.template,
          String(user.lang || 'en').slice(0, 5),
          rendered.subject,
          status,
          result.ok ? null : result.error?.slice(0, 500),
          result.provider,
          token,
          status === 'sent' ? new Date() : null,
          opts.adminId || null,
          opts.idempotencyKey || null,
        ],
      );
    } catch (err: any) {
      // Unique idempotency-key violation = a concurrent duplicate; treat as such.
      if (
        String(err?.message || '')
          .toLowerCase()
          .includes('idx_email_log_manual_idem')
      ) {
        return {
          ok: false,
          status: 'duplicate',
          reason: 'This email was already sent (duplicate request ignored).',
        };
      }
      this.logger.error(`manual send log insert failed: ${err?.message}`);
    }
    if (status === 'error') {
      this.logger.error(
        `Manual email '${opts.template}' to ${user.email} failed: ${result.error}`,
      );
    }
    return {
      ok: result.ok,
      status,
      reason: result.ok ? undefined : result.error,
      subject: rendered.subject,
      to: user.email,
      language: String(user.lang || 'en').slice(0, 2).toLowerCase(),
      template: opts.template,
    };
  }
}
