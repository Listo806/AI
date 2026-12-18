import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { PaddleService } from '../payments/paddle.service';
import { PlatformMailerService } from '../platform-mail/platform-mailer.service';
import { LIVE_BILLING_ENTRIES, CAN_REMIND } from './billing-calendar-entries';
import { PLANS, normalizePlanId } from '../plans/plan-config';

type DayQuery = {
  page?: number;
  limit?: number;
  status?: string;
  search?: string;
};

@Injectable()
export class AdminBillingCalendarService {
  private readonly logger = new Logger(AdminBillingCalendarService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly paddle: PaddleService,
    private readonly mailer: PlatformMailerService,
  ) {}

  private actionTableReady = false;

  /**
   * This is an audit/activity log only. It is NOT a second billing source of truth.
   * Paddle remains authoritative for subscription schedules and transaction status.
   */
  private async ensureActionTable(): Promise<void> {
    if (this.actionTableReady) return;
    await this.db.query(`
      CREATE TABLE IF NOT EXISTS billing_calendar_actions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        action_type VARCHAR(40) NOT NULL,
        subscription_id UUID,
        paddle_subscription_id VARCHAR(255),
        customer_id UUID,
        transaction_id VARCHAR(255),
        from_billed_at TIMESTAMPTZ,
        to_billed_at TIMESTAMPTZ,
        status VARCHAR(30) NOT NULL DEFAULT 'confirmed',
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await this.db.query(`CREATE INDEX IF NOT EXISTS idx_billing_calendar_actions_created ON billing_calendar_actions(created_at DESC)`);
    await this.db.query(`CREATE INDEX IF NOT EXISTS idx_billing_calendar_actions_subscription ON billing_calendar_actions(subscription_id, created_at DESC)`);
    this.actionTableReady = true;
  }

  private async recordAction(opts: {
    actionType: string;
    local?: any;
    transactionId?: string | null;
    fromBilledAt?: string | Date | null;
    toBilledAt?: string | Date | null;
    status?: string;
    metadata?: Record<string, any>;
  }): Promise<void> {
    try {
      await this.ensureActionTable();
      await this.db.query(
        `INSERT INTO billing_calendar_actions
          (action_type, subscription_id, paddle_subscription_id, customer_id, transaction_id,
           from_billed_at, to_billed_at, status, metadata, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,NOW())`,
        [
          opts.actionType,
          opts.local?.id || null,
          opts.local?.paddle_subscription_id || null,
          opts.local?.user_id || null,
          opts.transactionId || null,
          opts.fromBilledAt || null,
          opts.toBilledAt || null,
          opts.status || 'confirmed',
          JSON.stringify(opts.metadata || {}),
        ],
      );
    } catch (error: any) {
      this.logger.warn(`Billing calendar audit log failed: ${error?.message}`);
    }
  }

  private parseMonth(month?: string): { start: string; end: string } {
    const value = String(month || '').trim();
    if (value && !/^\d{4}-\d{2}$/.test(value)) {
      throw new BadRequestException('month must be YYYY-MM');
    }
    const base = value ? `${value}-01T00:00:00.000Z` : new Date().toISOString();
    const d = new Date(base);
    if (Number.isNaN(d.getTime()) || (value && d.toISOString().slice(0,7) !== value)) throw new BadRequestException('Invalid month');
    const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
    const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    return { start: start.toISOString(), end: end.toISOString() };
  }

  private assertDate(date: string): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) {
      throw new BadRequestException('date must be YYYY-MM-DD');
    }
    const d = new Date(`${date}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0,10) !== date) throw new BadRequestException('Invalid date');
    return date;
  }

  private planLabel(plan: string | null | undefined): string {
    const p = String(plan || '').toLowerCase();
    if (['team', 'business'].includes(p)) return 'Business Plan';
    if (['growth', 'scale'].includes(p)) return 'Scale Plan';
    if (p === 'solo') return 'Solo Plan';
    return plan ? String(plan) : 'Subscription';
  }

  private async getLocalSubscription(subscriptionId: string): Promise<any> {
    const { rows } = await this.db.query(
      `SELECT s.*,
              COALESCE(u.selected_plan, u.plan) AS user_plan,
              u.billing_cycle,
              u.id AS user_id,
              u.name AS user_name,
              u.email AS user_email
         FROM subscriptions s
         LEFT JOIN LATERAL (
           SELECT ux.*
             FROM users ux
            WHERE ux.paddle_subscription_id = s.paddle_subscription_id
               OR (s.team_id IS NOT NULL AND ux.team_id = s.team_id)
            ORDER BY CASE WHEN ux.paddle_subscription_id = s.paddle_subscription_id THEN 0 ELSE 1 END,
                     CASE WHEN ux.role = 'owner' THEN 0 ELSE 1 END,
                     ux.created_at ASC
            LIMIT 1
         ) u ON TRUE
        WHERE s.id::text = $1 OR s.paddle_subscription_id = $1
        ORDER BY s.created_at DESC
        LIMIT 1`,
      [subscriptionId],
    );
    if (!rows[0]) throw new NotFoundException('Subscription not found');
    if (rows[0].provider !== 'paddle' || !rows[0].paddle_subscription_id) {
      throw new BadRequestException('This subscription is not connected to Paddle');
    }
    return rows[0];
  }

  private async syncConfirmedPaddleSubscription(local: any, paddleSub: any): Promise<void> {
    const nextBilledAt =
      paddleSub?.nextBilledAt ?? paddleSub?.next_billed_at ?? paddleSub?.data?.nextBilledAt ?? paddleSub?.data?.next_billed_at ?? null;
    const status = paddleSub?.status ?? paddleSub?.data?.status ?? null;
    const customerId =
      paddleSub?.customerId ?? paddleSub?.customer_id ?? paddleSub?.data?.customerId ?? paddleSub?.data?.customer_id ?? null;

    await this.db.query(
      `UPDATE subscriptions
          SET current_period_end = COALESCE($1::timestamptz AT TIME ZONE 'UTC', current_period_end),
              status = COALESCE($2, status),
              paddle_customer_id = COALESCE($3, paddle_customer_id),
              updated_at = NOW()
        WHERE id = $4`,
      [nextBilledAt, status, customerId, local.id],
    );
  }

  private addDays(date: string, count: number): string {
    const d = new Date(date + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + count);
    return d.toISOString().slice(0,10);
  }

  private async entries(start: string, end: string): Promise<any[]> {
    const { rows } = await this.db.query(LIVE_BILLING_ENTRIES, [start.slice(0,10), end.slice(0,10)]);
    return rows.map((r: any) => {
      // A catalog quote is a forecast, never presented as a settled charge.
      const catalog = PLANS[normalizePlanId(r.plan)]?.pricing;
      const fallback = r.provider === 'paddle' && r.is_current && r.amount == null
        ? (String(r.billing_cycle).toLowerCase() === 'annual' ? catalog?.annualCents : catalog?.monthlyCents)
        : undefined;
      const amount = r.amount == null ? (fallback ? fallback / 100 : null) : Number(r.amount);
      const name = r.customer_name || r.email || 'Customer';
      const live = r.source === 'subscription' && r.is_current;
      const pending = CAN_REMIND.has(r.billing_status);
      return {
        id: r.entry_id, entryId: r.entry_id, subscriptionId: r.subscription_id,
        paddleSubscriptionId: r.paddle_subscription_id, paddleCustomerId: r.paddle_customer_id,
        provider: r.provider, source: r.source, isCurrent: r.is_current,
        customerId: r.customer_id, customerName: name, billingEmail: r.email,
        initials: name.split(/\s+/).filter(Boolean).slice(0,2).map((x: string) => x[0]).join('').toUpperCase(),
        planName: r.source === 'workspace' ? r.plan : this.planLabel(r.plan),
        planPriceLabel: amount == null ? '—' : amount + ' ' + r.currency + (r.billing_cycle==='annual'?' / year':' / month'),
        billingAt: new Date(r.due_at).toISOString(), date: r.date,
        status: r.billing_status, expectedAmount: amount, dueToday: amount,
        currency: r.currency || 'USD', amountEstimated: r.is_current && ['paddle','stripe','paypal','manual'].includes(r.provider),
        paymentId: r.payment_id, paddleTransactionId: r.paddle_transaction_id,
        rescheduleEligible: pending && live && (r.provider === 'ecuador_bank' || (r.provider === 'paddle' && !!r.paddle_subscription_id) ||
          (r.provider === 'nuvei' && r.billing_status === 'scheduled')),
        reminderEligible: pending && amount != null && !!r.customer_id &&
          (r.provider === 'paddle' ? !!r.paddle_customer_id : !!r.email),
        refundEligible: r.billing_status === 'paid' && !!r.paddle_transaction_id,
        retryEligible: r.provider === 'paddle' && ['failed','past_due'].includes(r.billing_status),
      };
    });
  }

  private totals(rows: any[]) {
    const amounts: Record<string, number> = {};
    let unknownAmountCount = 0;
    for (const row of rows) {
      if (row.expectedAmount == null) { unknownAmountCount++; continue; }
      amounts[row.currency] = Math.round(((amounts[row.currency] || 0) + row.expectedAmount) * 100) / 100;
    }
    const currencies = Object.keys(amounts);
    const currency = currencies.length === 1 ? currencies[0] : 'USD';
    return { count: rows.length, amount: currencies.length > 1 || unknownAmountCount ? null : (amounts[currency] || 0), amounts, currency, unknownAmountCount };
  }

  private groupDays(entries: any[]) {
    const groups = new Map<string, any[]>();
    for (const entry of entries) {
      const group = groups.get(entry.date) || [];
      group.push(entry);
      groups.set(entry.date, group);
    }
    return [...groups.entries()].map(([date, rows]) => {
      const totals = this.totals(rows);
      return { date, customerCount: rows.length, expectedAmount: totals.amount,
        amounts: totals.amounts, unknownAmountCount: totals.unknownAmountCount,
        currency: totals.currency, statuses: [...new Set(rows.map(row => row.status))] };
    });
  }

  async getOverview(month?: string) {
    const { start, end } = this.parseMonth(month);
    const today = new Date().toISOString().slice(0,10);
    const [monthRows, nextRows, active, churn, sync] = await Promise.all([
      this.entries(start, end),
      this.entries(today, this.addDays(today,30)),
      this.db.query(`SELECT (SELECT count(*) FROM subscriptions WHERE provider IS DISTINCT FROM 'nuvei' AND status IN ('active','trialing')) +
                    (SELECT count(*) FROM nuvei_subscriptions WHERE status IN ('active','trialing')) +
                    (SELECT count(*) FROM workspace_recurring_contracts WHERE status='active') AS value`),
      this.db.query(`SELECT count(*) FILTER(WHERE status='canceled' AND changed_at >= $1 AND changed_at < $2)::int canceled,
                   count(*) FILTER(WHERE created_at < $2)::int base FROM (
                     SELECT status, updated_at AT TIME ZONE 'UTC' AS changed_at, created_at AT TIME ZONE 'UTC' AS created_at
                     FROM subscriptions WHERE provider IS DISTINCT FROM 'nuvei'
                     UNION ALL SELECT status, COALESCE(canceled_at,updated_at),created_at FROM nuvei_subscriptions
                   ) all_subscriptions`,[start,end]),
      this.db.query(`SELECT greatest((SELECT max(updated_at) FROM subscriptions),
        (SELECT max(updated_at) FROM cortexa_ec_bank_transfers),
        (SELECT max(updated_at) FROM workspace_recurring_contracts),
        (SELECT max(updated_at) FROM datafast_renewals),
        (SELECT max(updated_at) FROM nuvei_subscriptions),
        (SELECT max(created_at) FROM nuvei_transactions),
        (SELECT max(created_at) FROM payments),
        (SELECT max(created_at) FROM webhook_events WHERE provider='paddle')) AS value`),
    ]);
    // Revenue KPI remains actual collection date, not the due date of a late
    // payment. Bank/other native ledgers are the source; no duplicate mirror.
    const revenue = await this.db.query(`SELECT COALESCE(sum(amount),0)::float AS value FROM (
      SELECT p.amount FROM payments p JOIN subscriptions s ON s.id=p.subscription_id
        WHERE s.provider NOT IN ('ecuador_bank','nuvei') AND p.currency='USD'
        AND p.status IN ('succeeded','paid','completed') AND p.payment_date >= $1 AND p.payment_date < $2
      UNION ALL SELECT b.amount_cents::numeric/100 FROM cortexa_ec_bank_transfers b
        WHERE b.status='verified' AND b.currency='USD' AND b.reviewed_at >= $1 AND b.reviewed_at < $2
      UNION ALL SELECT n.amount FROM nuvei_transactions n WHERE n.status IN ('success','partially_refunded','refund_pending') AND n.currency='USD'
        AND n.kind IN ('activation','recurring') AND n.created_at >= $1 AND n.created_at < $2
    ) x`,[start,end]);
    const canceled = Number(churn.rows[0]?.canceled || 0);
    const base = Number(churn.rows[0]?.base || 0);
    return {
      apiVersion: '46.1', readAt: new Date().toISOString(),
      monthlyRevenue: Number(revenue.rows[0]?.value || 0),
      activeSubscriptions: Number(active.rows[0]?.value || 0),
      mrrForecast: nextRows.filter(r=>r.currency==='USD' && r.status==='scheduled').reduce((n,r)=>n+(r.expectedAmount ?? 0),0),
      failedPayments: monthRows.filter(r=>r.status==='failed').length,
      churnRate: base ? canceled/base*100 : 0, lastSyncAt: sync.rows[0]?.value || null,
      lastSyncLabel: sync.rows[0]?.value ? new Date(sync.rows[0].value).toLocaleString() : '—',
    };
  }

  async getMonth(month?: string) {
    const { start, end } = this.parseMonth(month);
    const days = this.groupDays(await this.entries(start, end));
    let nearby: { previous_date?: string; next_date?: string } = {};
    if (!days.length) {
      // The nearest dates are from the same calendar projection, not guessed
      // from a subscription's creation date or an unrelated webhook.
      const result = await this.db.query(`SELECT max(date) FILTER (WHERE date < $3::text) AS previous_date,
        min(date) FILTER (WHERE date >= $4::text) AS next_date
        FROM (${LIVE_BILLING_ENTRIES}) entries`, ['2000-01-01','2100-01-01',start,end]);
      nearby = result.rows[0] || {};
    }
    return { apiVersion: '46.1', readAt: new Date().toISOString(), days, timezone: 'UTC',
      previousBillingDate: nearby.previous_date || null, nextBillingDate: nearby.next_date || null };
  }

  async getDay(date: string, query: DayQuery = {}) {
    this.assertDate(date);
    const page = Math.max(1, Math.trunc(Number(query.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(query.limit) || 7)));
    const rows = await this.entries(date,this.addDays(date,1));
    const summary: Record<string, any> = {};
    for (const status of ['scheduled','paid','failed','past_due'])
      summary[status] = this.totals(rows.filter(r=>r.status===status));
    const search = String(query.search || '').trim().toLowerCase();
    const status = String(query.status || 'all').toLowerCase();
    const filtered = rows.filter(r=>(status==='all' || r.status===status) &&
      (!search || [r.customerName,r.billingEmail,r.customerId].some(x=>String(x||'').toLowerCase().includes(search))));
    const totalPages = Math.max(1,Math.ceil(filtered.length/limit));
    const actualPage = Math.min(page,totalPages);
    return { summary, customers: filtered.slice((actualPage-1)*limit,actualPage*limit),
      total: filtered.length, page: actualPage, totalPages, timezone: 'UTC', apiVersion: '46.1', readAt: new Date().toISOString() };
  }

  async getUpcoming(limit = 5) {
    const today = new Date().toISOString().slice(0,10);
    const rows = await this.entries(today,this.addDays(today,366));
    return this.groupDays(rows.filter(r=>r.status==='scheduled')).slice(0,Math.min(90,Math.max(1,Math.trunc(Number(limit)||5))))
      .map(r=>({...r,label: new Date(r.date+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'})}));
  }

  private async selectedEntry(entryId: string, date: string) {
    this.assertDate(date);
    const row = (await this.entries(date,this.addDays(date,1))).find(r=>r.entryId===entryId);
    if (!row) throw new ConflictException('Payment changed. Refresh the calendar and select it again.');
    return row;
  }

  async reminderPreview(entryId: string, date: string) {
    const row = await this.selectedEntry(entryId,date);
    if (!row.reminderEligible) throw new BadRequestException('A reminder is not available for this payment.');
    let email = row.billingEmail;
    if (row.provider==='paddle') {
      // Do not send to a guessed team email if Paddle has another billing address.
      const c: any = await this.paddle.getCustomer(row.paddleCustomerId);
      email = c?.email ?? c?.data?.email;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Billing email is unavailable.');
    return {...row,billingEmail:email};
  }

  async sendEntryReminder(entryId: string, body: any) {
    const row = await this.reminderPreview(entryId,String(body?.date||''));
    // Require the exact preview to still match before sending the customer's
    // edited message. The recipient is always resolved on the server.
    if (body?.billingAt!==row.billingAt || body?.email!==row.billingEmail ||
        body?.expectedAmount!==row.expectedAmount || body?.status!==row.status)
      throw new ConflictException('Billing details changed. Reopen the reminder before sending.');
    const subject = typeof body?.subject==='string' ? body.subject.trim() : '';
    const message = typeof body?.message==='string' ? body.message.trim() : '';
    if (!subject || subject.length>200 || /[\r\n]/.test(subject) || !message || message.length>10000)
      throw new BadRequestException('Subject and message are required (maximum 200 / 10000 characters).');
    const entities: Record<string,string> = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
    const escaped = message.replace(/[&<>"']/g,c=>entities[c]);
    const result = await this.mailer.sendCustomEmail({
      to: row.billingEmail, userId:row.customerId, subject, text:message,
      html:'<p>'+escaped.replace(/\r?\n/g,'<br>')+'</p>', template:'billing_calendar_reminder',
    });
    if (result.sent) await this.recordAction({actionType:'reminder_sent',
      local:{id:row.source==='subscription'?row.subscriptionId:null,user_id:row.customerId,paddle_subscription_id:row.paddleSubscriptionId},
      metadata:{entryId,scheduledAt:row.billingAt,messageId:result.messageId}});
    return {success:result.sent===true,sent:result.sent===true,status:result.status,
      message:result.sent?'Reminder sent.':'Email provider did not accept the reminder.',reason:result.reason||null};
  }

  private timeAgo(value: any): string {
    const when = new Date(value);
    const diff = Math.max(0, Date.now() - when.getTime());
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
    return `${Math.floor(mins / 1440)}d ago`;
  }

  private webhookActivityMeta(row: any) {
    const eventType = String(row.event_type || '');
    const dataStatus = String(row.data_status || '').toLowerCase();
    const action = String(row.adjustment_action || '').toLowerCase();
    const adjustmentStatus = String(row.adjustment_status || '').toLowerCase();
    if (eventType === 'transaction.completed' || eventType === 'transaction.paid') {
      return { kind: row.data_subscription_id ? 'renewed' : 'payment_success', title: row.data_subscription_id ? 'Subscription renewed' : 'Payment successful' };
    }
    if (eventType === 'transaction.payment_failed' || eventType === 'transaction.past_due') {
      return { kind: 'payment_failed', title: 'Payment failed' };
    }
    if (eventType === 'subscription.past_due' || dataStatus === 'past_due') {
      return { kind: 'past_due', title: 'Subscription past due' };
    }
    if (eventType === 'subscription.canceled' || dataStatus === 'canceled') {
      return { kind: 'canceled', title: 'Subscription canceled' };
    }
    if (dataStatus === 'paused') return { kind: 'paused', title: 'Subscription paused' };
    if ((eventType === 'adjustment.created' || eventType === 'adjustment.updated') && action === 'refund') {
      return {
        kind: adjustmentStatus === 'pending_approval' ? 'refund_pending' : 'refund',
        title: adjustmentStatus === 'pending_approval' ? 'Refund pending' : 'Refund processed',
      };
    }
    if (eventType === 'subscription.updated' && row.next_billed_at) {
      return { kind: 'billing_date_updated', title: 'Billing date updated' };
    }
    return null;
  }

  async getActivity(limit = 5) {
    await this.ensureActionTable();
    const safeLimit = Math.min(100, Math.max(1, Number(limit || 5)));
    const [actionsRes, eventsRes, nativeRes] = await Promise.all([
      this.db.query(
        `SELECT a.id::text AS id, a.action_type, a.status, a.created_at AS happened_at,
                a.subscription_id::text AS subscription_id, a.paddle_subscription_id,
                a.customer_id::text AS customer_id, a.transaction_id,
                a.from_billed_at, a.to_billed_at, a.metadata,
                COALESCE(NULLIF(u.name,''),u.email,'Customer') AS customer_name
           FROM billing_calendar_actions a
           LEFT JOIN users u ON u.id=a.customer_id
          ORDER BY a.created_at DESC LIMIT $1`,
        [safeLimit * 2],
      ),
      this.db.query(
        `SELECT w.id::text AS id, w.event_type, COALESCE(w.processed_at,w.created_at) AS happened_at,
                w.payload#>>'{data,id}' AS data_id,
                w.payload#>>'{data,status}' AS data_status,
                w.payload#>>'{data,subscription_id}' AS data_subscription_id,
                w.payload#>>'{data,customer_id}' AS data_customer_id,
                w.payload#>>'{data,next_billed_at}' AS next_billed_at,
                w.payload#>>'{data,action}' AS adjustment_action,
                w.payload#>>'{data,transaction_id}' AS adjustment_transaction_id,
                w.payload#>>'{data,status}' AS adjustment_status,
                COALESCE(p.paddle_transaction_id,
                         CASE WHEN w.event_type LIKE 'transaction.%' THEN w.payload#>>'{data,id}' END,
                         w.payload#>>'{data,transaction_id}') AS transaction_id,
                p.amount::float AS amount, p.currency,
                COALESCE(s.id::text, ps.id::text) AS subscription_id,
                COALESCE(s.paddle_subscription_id, ps.paddle_subscription_id,
                         w.payload#>>'{data,subscription_id}',
                         CASE WHEN w.event_type LIKE 'subscription.%' THEN w.payload#>>'{data,id}' END) AS paddle_subscription_id,
                COALESCE(u.id::text, uc.id::text) AS customer_id,
                COALESCE(NULLIF(u.name,''),NULLIF(uc.name,''),u.email,uc.email,'Customer') AS customer_name
           FROM webhook_events w
           LEFT JOIN payments p ON p.paddle_transaction_id = CASE WHEN w.event_type LIKE 'transaction.%' THEN w.payload#>>'{data,id}' ELSE w.payload#>>'{data,transaction_id}' END
           LEFT JOIN subscriptions s ON s.id=p.subscription_id
           LEFT JOIN subscriptions ps ON ps.paddle_subscription_id = COALESCE(
                w.payload#>>'{data,subscription_id}',
                CASE WHEN w.event_type LIKE 'subscription.%' THEN w.payload#>>'{data,id}' END)
           LEFT JOIN LATERAL (
             SELECT ux.id,ux.name,ux.email FROM users ux
              WHERE (s.team_id IS NOT NULL AND ux.team_id=s.team_id)
                 OR ux.paddle_subscription_id=s.paddle_subscription_id
              ORDER BY CASE WHEN ux.role='owner' THEN 0 ELSE 1 END LIMIT 1
           ) u ON TRUE
           LEFT JOIN LATERAL (
             SELECT ux.id,ux.name,ux.email FROM users ux
              WHERE ux.paddle_customer_id=w.payload#>>'{data,customer_id}'
                 OR ux.paddle_subscription_id=COALESCE(w.payload#>>'{data,subscription_id}',CASE WHEN w.event_type LIKE 'subscription.%' THEN w.payload#>>'{data,id}' END)
              ORDER BY CASE WHEN ux.role='owner' THEN 0 ELSE 1 END LIMIT 1
           ) uc ON TRUE
          WHERE w.provider='paddle'
            AND w.event_type IN ('transaction.completed','transaction.paid','transaction.payment_failed','transaction.past_due',
                                 'subscription.updated','subscription.past_due','subscription.canceled',
                                 'adjustment.created','adjustment.updated')
          ORDER BY COALESCE(w.processed_at,w.created_at) DESC LIMIT $1`,
        [safeLimit * 4],
      ),
      this.db.query(`SELECT * FROM (
        SELECT 'nuvei:'||n.id AS id, 'nuvei' AS source, n.status,
          n.created_at AS happened_at, n.amount, n.currency, n.provider_transaction_id AS transaction_id,
          COALESCE(n.user_id,s.user_id) AS customer_id,
          COALESCE(NULLIF(u.name,''),s.email,u.email,'Customer') AS customer_name
        FROM nuvei_transactions n LEFT JOIN nuvei_subscriptions s ON s.id=n.subscription_id
        LEFT JOIN users u ON u.id=COALESCE(n.user_id,s.user_id)
        WHERE n.kind IN ('activation','recurring') AND n.status IN ('success','partially_refunded','failure','failed','declined')
        UNION ALL
        SELECT 'bank:'||b.id,'ecuador_bank', 'success', b.reviewed_at, b.amount_cents::numeric/100,
          b.currency,b.reference,b.user_id,COALESCE(NULLIF(u.name,''),u.email,'Customer')
        FROM cortexa_ec_bank_transfers b LEFT JOIN users u ON u.id=b.user_id
        WHERE b.status='verified' AND b.reviewed_at IS NOT NULL AND b.offer_type IN ('regular','trial')
      ) native ORDER BY happened_at DESC LIMIT $1`, [safeLimit]),
    ]);

    const actionMap: Record<string, { kind: string; title: string }> = {
      rescheduled: { kind: 'billing_date_updated', title: 'Billing date updated' },
      paused: { kind: 'paused', title: 'Subscription paused' },
      canceled: { kind: 'canceled', title: 'Subscription canceled' },
      reminder_sent: { kind: 'reminder', title: 'Billing reminder sent' },
      refund_requested: { kind: 'refund_pending', title: 'Refund requested' },
    };
    const actionRows = actionsRes.rows.map((r: any) => {
      const meta = actionMap[r.action_type] || { kind: r.action_type, title: r.action_type };
      return {
        id: `action:${r.id}`, source: 'cortexa', ...meta,
        customerId: r.customer_id || null, customerName: r.customer_name,
        subscriptionId: r.subscription_id || null, paddleSubscriptionId: r.paddle_subscription_id || null,
        transactionId: r.transaction_id || null, happenedAt: r.happened_at,
        timeAgo: this.timeAgo(r.happened_at), amountLabel: '',
        fromBilledAt: r.from_billed_at || null, toBilledAt: r.to_billed_at || null,
        metadata: r.metadata || {},
      };
    });
    const webhookRows = eventsRes.rows
      .map((r: any) => {
        const meta = this.webhookActivityMeta(r);
        if (!meta) return null;
        const amount = Number(r.amount || 0);
        return {
          id: `webhook:${r.id}`, source: 'paddle', ...meta,
          eventType: r.event_type, customerId: r.customer_id || null,
          customerName: r.customer_name, subscriptionId: r.subscription_id || null,
          paddleSubscriptionId: r.paddle_subscription_id || null,
          transactionId: r.transaction_id || null, happenedAt: r.happened_at,
          timeAgo: this.timeAgo(r.happened_at),
          amountLabel: amount ? `${meta.kind === 'payment_success' || meta.kind === 'renewed' ? '+' : ''}$${amount.toFixed(2)}` : '',
          currency: r.currency || 'USD', nextBilledAt: r.next_billed_at || null,
        };
      })
      .filter(Boolean);

    const nativeRows = nativeRes.rows.map((r: any) => {
      const paid = ['success','partially_refunded'].includes(r.status);
      return { id:r.id, source:r.source, kind:paid?'payment_success':'payment_failed',
        title:paid?'Payment received':'Payment failed', customerId:r.customer_id, customerName:r.customer_name,
        transactionId:r.transaction_id, happenedAt:r.happened_at, timeAgo:this.timeAgo(r.happened_at),
        currency:r.currency, amountLabel:r.amount == null ? '' : `${r.currency} ${Number(r.amount).toFixed(2)}` };
    });
    return [...actionRows, ...webhookRows, ...nativeRows]
      .sort((a: any, b: any) => new Date(b.happenedAt).getTime() - new Date(a.happenedAt).getTime())
      .slice(0, safeLimit);
  }

  async getExceptions() {
    await this.ensureActionTable();
    const today = new Date().toISOString().slice(0,10);
    const [live, { rows }] = await Promise.all([this.entries('2000-01-01',this.addDays(today,1)), this.db.query(
      `SELECT
         (SELECT COUNT(DISTINCT subscription_id) FROM payments WHERE status IN ('failed','declined','past_due') AND created_at >= NOW()-INTERVAL '30 days')::int AS failed_payments,
         (SELECT COUNT(*) FROM subscriptions WHERE provider='paddle' AND status='past_due')::int AS past_due,
         (SELECT COUNT(*) FROM billing_calendar_actions WHERE action_type='rescheduled' AND status='confirmed' AND created_at >= NOW()-INTERVAL '30 days')::int AS rescheduled,
         (SELECT COUNT(*) FROM subscriptions WHERE provider='paddle' AND (paddle_subscription_id IS NULL OR current_period_end IS NULL OR status IS NULL))::int AS needs_review,
         (SELECT COUNT(*) FROM webhook_events WHERE provider='paddle' AND event_type IN ('adjustment.created','adjustment.updated')
             AND payload#>>'{data,action}'='refund' AND payload#>>'{data,status}'='pending_approval')::int AS refund_pending`,
    )]);
    const r = rows[0] || {};
    return {
      failedPayments: live.filter(x=>x.status==='failed' && x.date>=this.addDays(today,-30)).length,
      pastDue: live.filter(x=>x.status==='past_due').length,
      rescheduled: Number(r.rescheduled || 0),
      needsReview: Number(r.needs_review || 0),
      refundPending: Number(r.refund_pending || 0),
    };
  }

  async getExceptionRecords(type = 'all', limit = 100) {
    await this.ensureActionTable();
    const safeLimit = Math.min(500, Math.max(1, Number(limit || 100)));
    const key = String(type || 'all').toLowerCase();
    const result: any[] = [];

    if (['all','failed_payments','past_due'].includes(key)) {
      const today = new Date().toISOString().slice(0,10);
      const live = await this.entries(key==='failed_payments'?this.addDays(today,-30):'2000-01-01',this.addDays(today,1));
      for (const r of live) {
        const failed = r.status==='failed' && r.date>=this.addDays(today,-30) && key!=='past_due';
        const pastDue = r.status==='past_due' && key!=='failed_payments';
        if (failed || pastDue) result.push({
          exception_type:failed?'failed_payments':'past_due',record_id:r.entryId,
          subscription_id:r.subscriptionId,paddle_subscription_id:r.paddleSubscriptionId,customer_id:r.customerId,
          customer_name:r.customerName,transaction_id:r.paddleTransactionId,amount:r.expectedAmount,currency:r.currency,
          occurred_at:r.billingAt,status:r.status,
        });
      }
    }
    if (key === 'all' || key === 'rescheduled') {
      const { rows } = await this.db.query(
        `SELECT 'rescheduled'::text AS exception_type, a.id::text AS record_id, a.subscription_id::text AS subscription_id,
                a.paddle_subscription_id, a.customer_id::text AS customer_id,
                COALESCE(NULLIF(u.name,''),u.email,'Customer') AS customer_name, a.transaction_id,
                NULL::float AS amount, 'USD'::text AS currency, a.created_at AS occurred_at, a.status,
                a.from_billed_at, a.to_billed_at
           FROM billing_calendar_actions a LEFT JOIN users u ON u.id=a.customer_id
          WHERE a.action_type='rescheduled' AND a.status='confirmed' AND a.created_at>=NOW()-INTERVAL '30 days'
          ORDER BY a.created_at DESC LIMIT $1`, [safeLimit]);
      result.push(...rows);
    }
    if (key === 'all' || key === 'needs_review') {
      const { rows } = await this.db.query(
        `SELECT 'needs_review'::text AS exception_type, s.id::text AS record_id, s.id::text AS subscription_id,
                s.paddle_subscription_id, u.id::text AS customer_id, COALESCE(NULLIF(u.name,''),u.email,'Customer') AS customer_name,
                NULL::text AS transaction_id, NULL::float AS amount, 'USD'::text AS currency,
                s.updated_at AS occurred_at, COALESCE(s.status,'unknown') AS status
           FROM subscriptions s
           LEFT JOIN LATERAL (SELECT ux.* FROM users ux WHERE ux.paddle_subscription_id=s.paddle_subscription_id OR ux.team_id=s.team_id ORDER BY CASE WHEN ux.role='owner' THEN 0 ELSE 1 END LIMIT 1) u ON TRUE
          WHERE s.provider='paddle' AND (s.paddle_subscription_id IS NULL OR s.current_period_end IS NULL OR s.status IS NULL)
          ORDER BY s.updated_at DESC LIMIT $1`, [safeLimit]);
      result.push(...rows);
    }
    if (key === 'all' || key === 'refund_pending') {
      const { rows } = await this.db.query(
        `SELECT 'refund_pending'::text AS exception_type, w.id::text AS record_id,
                s.id::text AS subscription_id, s.paddle_subscription_id,
                u.id::text AS customer_id, COALESCE(NULLIF(u.name,''),u.email,'Customer') AS customer_name,
                w.payload#>>'{data,transaction_id}' AS transaction_id, NULL::float AS amount, 'USD'::text AS currency,
                COALESCE(w.processed_at,w.created_at) AS occurred_at, w.payload#>>'{data,status}' AS status
           FROM webhook_events w
           LEFT JOIN subscriptions s ON s.paddle_subscription_id=w.payload#>>'{data,subscription_id}'
           LEFT JOIN LATERAL (SELECT ux.* FROM users ux WHERE ux.paddle_subscription_id=s.paddle_subscription_id OR ux.team_id=s.team_id ORDER BY CASE WHEN ux.role='owner' THEN 0 ELSE 1 END LIMIT 1) u ON TRUE
          WHERE w.provider='paddle' AND w.event_type IN ('adjustment.created','adjustment.updated')
            AND w.payload#>>'{data,action}'='refund' AND w.payload#>>'{data,status}'='pending_approval'
          ORDER BY COALESCE(w.processed_at,w.created_at) DESC LIMIT $1`, [safeLimit]);
      result.push(...rows);
    }

    return {
      type: key,
      total: result.length,
      data: result
        .sort((a: any,b: any)=>new Date(b.occurred_at).getTime()-new Date(a.occurred_at).getTime())
        .slice(0,safeLimit)
        .map((r: any)=>({
          exceptionType:r.exception_type, recordId:r.record_id, subscriptionId:r.subscription_id,
          paddleSubscriptionId:r.paddle_subscription_id, customerId:r.customer_id, customerName:r.customer_name,
          transactionId:r.transaction_id, amount:r.amount==null?null:Number(r.amount), currency:r.currency||'USD',
          occurredAt:r.occurred_at, status:r.status, fromBilledAt:r.from_billed_at||null, toBilledAt:r.to_billed_at||null,
        })),
    };
  }

  private buildNextBilledAt(body: { date?: string; time?: string; nextBilledAt?: string }): string {
    if (body.nextBilledAt) {
      const d = new Date(body.nextBilledAt);
      if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now()) throw new BadRequestException('New billing date must be in the future');
      return d.toISOString();
    }
    if (!body.date) throw new BadRequestException('date is required');
    this.assertDate(body.date);
    const time = /^\d{2}:\d{2}$/.test(String(body.time || '')) ? body.time : '12:00';
    const d = new Date(`${body.date}T${time}:00.000Z`);
    if (Number.isNaN(d.getTime())) throw new BadRequestException('Invalid billing date/time');
    if (d.getTime() <= Date.now()) throw new BadRequestException('New billing date must be in the future');
    return d.toISOString();
  }

  async reschedule(subscriptionId: string, body: any) {
    const row = await this.selectedEntry(String(body?.entryId || ''),String(body?.date || ''));
    if (row.subscriptionId!==subscriptionId || !row.rescheduleEligible || row.billingAt!==body?.previousBilledAt || row.expectedAmount!==body?.previousAmount)
      throw new ConflictException('This payment cannot be rescheduled or its date changed. Refresh the calendar.');
    const nextBilledAt = this.buildNextBilledAt({nextBilledAt:body?.nextBilledAt});
    const previousBilledAt = row.billingAt;
    let confirmedAt = nextBilledAt;
    let updated: any = null;
    if (row.provider==='ecuador_bank') {
      // Manual payment collection date only. Never extend paid access, issue a
      // transfer, change the price, or modify an entitlement here.
      await this.db.transaction(async client => {
        const s = (await client.query(`SELECT s.id,s.current_period_end,s.status,t.subscription_id AS current_id
           FROM subscriptions s JOIN teams t ON t.id=s.team_id WHERE s.id=$1 AND s.provider='ecuador_bank' FOR UPDATE OF s`,[subscriptionId])).rows[0];
        if (!s || s.current_id!==s.id || !['active','trialing','past_due'].includes(s.status) || !s.current_period_end)
          throw new ConflictException('Bank subscription changed.');
        const date = (await client.query(`SELECT COALESCE(d.scheduled_at,s.current_period_end AT TIME ZONE 'UTC') AS due
          FROM subscriptions s LEFT JOIN billing_calendar_bank_dates d ON d.subscription_id=s.id AND d.period_end=s.current_period_end WHERE s.id=$1`,[subscriptionId])).rows[0]?.due;
        if (!date || new Date(date).toISOString()!==previousBilledAt) throw new ConflictException('Bank billing date changed.');
        const r = await client.query(`INSERT INTO billing_calendar_bank_dates(subscription_id,period_end,scheduled_at)
          SELECT id,current_period_end,$2 FROM subscriptions WHERE id=$1
          ON CONFLICT(subscription_id,period_end) DO UPDATE SET scheduled_at=excluded.scheduled_at,updated_at=now()
          RETURNING scheduled_at`,[subscriptionId,nextBilledAt]);
        confirmedAt=new Date(r.rows[0].scheduled_at).toISOString();
      });
    } else if (row.provider==='nuvei') {
      // The existing Nuvei worker uses this DB schedule. Only future,
      // unclaimed cycles can move; never race a due/in-flight charge.
      await this.db.transaction(async client => {
        const r = await client.query(`UPDATE nuvei_subscriptions n SET next_billing_date=$3,updated_at=now()
          FROM subscriptions s WHERE s.id=$1 AND s.nuvei_subscription_id=n.id
          AND n.next_billing_date=$2 AND n.next_billing_date>now()
          AND n.status IN ('active','trialing') AND NOT COALESCE(n.cancel_at_period_end,false)
          AND NOT EXISTS (SELECT 1 FROM nuvei_transactions tx WHERE tx.subscription_id=n.id AND tx.kind='recurring'
            AND tx.period_key=to_char(n.next_billing_date AT TIME ZONE 'UTC','YYYY-MM-DD'))
          RETURNING n.next_billing_date`,[subscriptionId,previousBilledAt,nextBilledAt]);
        if (!r.rows.length) throw new ConflictException('Nuvei billing cycle is no longer available to move.');
        confirmedAt=new Date(r.rows[0].next_billing_date).toISOString();
        await client.query(`UPDATE subscriptions SET current_period_end=$2::timestamptz AT TIME ZONE 'UTC',updated_at=now() WHERE id=$1`,[subscriptionId,confirmedAt]);
      });
    } else if (row.provider==='paddle') {
      const local=await this.getLocalSubscription(subscriptionId);
      const current:any=await this.paddle.getSubscription(local.paddle_subscription_id);
      const currentAt=current?.nextBilledAt ?? current?.next_billed_at ?? current?.data?.nextBilledAt ?? current?.data?.next_billed_at;
      if (!currentAt || new Date(currentAt).toISOString()!==previousBilledAt)
        throw new ConflictException('Paddle schedule changed. Refresh before trying again.');
      updated=await this.paddle.changeNextBillingDate(local.paddle_subscription_id,nextBilledAt,body?.prorationBillingMode || 'prorated_next_billing_period');
      const actual=updated?.nextBilledAt ?? updated?.next_billed_at ?? updated?.data?.nextBilledAt ?? updated?.data?.next_billed_at;
      if (!actual || Number.isNaN(new Date(actual).getTime())) throw new ConflictException('Paddle did not confirm the new billing date. Check the provider before retrying.');
      confirmedAt=new Date(actual).toISOString();
      await this.syncConfirmedPaddleSubscription(local,updated);
      if (confirmedAt!==nextBilledAt) throw new ConflictException('Paddle returned a different date. Calendar mirrored the provider; refresh.');
    } else throw new BadRequestException('Rescheduling is not supported by this billing source.');
    await this.recordAction({actionType:'rescheduled',local:{id:subscriptionId,user_id:row.customerId,paddle_subscription_id:row.paddleSubscriptionId},
      fromBilledAt:previousBilledAt,toBilledAt:confirmedAt,metadata:{provider:row.provider}});
    return {success:true,confirmed:true,subscriptionId,previousBilledAt,nextBilledAt:confirmedAt,provider:row.provider,
      manualCollectionOnly:row.provider==='ecuador_bank'};
  }

  async bulkReschedule(body: any) {
    const ids: string[] = Array.from(new Set<string>((body.subscriptionIds || []).map((x: any) => String(x)).filter((x: string) => Boolean(x))));
    if (!ids.length) throw new BadRequestException('subscriptionIds is required');
    if (ids.length > 100) throw new BadRequestException('Maximum 100 subscriptions per bulk action');
    const results: any[] = [];
    for (const id of ids) {
      try {
        const selection = Array.isArray(body.entries) ? body.entries.find((x: any) => x.subscriptionId===id) : null;
        const result = await this.reschedule(id, {...body,...selection});
        results.push({ subscriptionId: id, success: true, nextBilledAt: result.nextBilledAt });
      } catch (error: any) {
        this.logger.warn(`Bulk reschedule failed for ${id}: ${error?.message}`);
        results.push({ subscriptionId: id, success: false, error: error?.message || 'Failed' });
      }
    }
    return {
      success: results.every((x) => x.success),
      succeeded: results.filter((x) => x.success).length,
      failed: results.filter((x) => !x.success).length,
      results,
    };
  }

  async pause(subscriptionId: string, body: { immediately?: boolean; resumeAt?: string }) {
    const local = await this.getLocalSubscription(subscriptionId);
    const updated = await this.paddle.pauseSubscription(
      local.paddle_subscription_id,
      !!body?.immediately,
      body?.resumeAt,
    );
    await this.syncConfirmedPaddleSubscription(local, updated);
    await this.recordAction({ actionType: 'paused', local, metadata: { immediately: !!body?.immediately, resumeAt: body?.resumeAt || null } });
    return { success: true, subscription: updated };
  }

  async cancel(subscriptionId: string, body: { immediately?: boolean }) {
    const local = await this.getLocalSubscription(subscriptionId);
    await this.paddle.cancelSubscription(local.paddle_subscription_id, !!body?.immediately);
    // Read back from Paddle after the mutation, then mirror only confirmed state.
    const updated = await this.paddle.getSubscription(local.paddle_subscription_id);
    await this.syncConfirmedPaddleSubscription(local, updated);
    await this.recordAction({ actionType: 'canceled', local, metadata: { immediately: !!body?.immediately } });
    return { success: true, subscription: updated };
  }

  async getReminderTarget(subscriptionId: string) {
    const local = await this.getLocalSubscription(subscriptionId);
    const subscription: any = await this.paddle.getSubscription(local.paddle_subscription_id);
    const url =
      subscription?.managementUrls?.updatePaymentMethod ??
      subscription?.management_urls?.update_payment_method ??
      subscription?.data?.managementUrls?.updatePaymentMethod ??
      subscription?.data?.management_urls?.update_payment_method ??
      null;
    return {
      success: true,
      customerId: local.user_id || null,
      customerName: local.user_name || local.user_email || null,
      email: local.user_email || null,
      updatePaymentMethodUrl: url,
      message: url
        ? 'Use this Paddle-authenticated URL in the existing mail/reminder workflow.'
        : 'Paddle did not return an update-payment-method URL for this subscription.',
    };
  }

  async getTransaction(transactionId: string) {
    if (!transactionId || !transactionId.startsWith('txn_')) {
      throw new BadRequestException('A valid Paddle transaction id is required');
    }
    return this.paddle.getTransaction(transactionId);
  }

  async refund(subscriptionId: string, body: { transactionId?: string; type?: 'full'|'partial'; reason?: string; itemId?: string; amount?: string }) {
    const local = await this.getLocalSubscription(subscriptionId);
    const transactionId = String(body?.transactionId || '').trim();
    if (!transactionId) throw new BadRequestException('transactionId is required');
    const type = body?.type === 'partial' ? 'partial' : 'full';
    if (type === 'partial' && (!body?.itemId || !body?.amount)) {
      throw new BadRequestException('itemId and amount are required for a partial refund');
    }
    const adjustment = await this.paddle.refundTransaction(transactionId, {
      type,
      reason: String(body?.reason || 'requested_by_admin').trim() || 'requested_by_admin',
      itemId: body?.itemId,
      amount: body?.amount,
    });
    const status = String(adjustment?.status ?? adjustment?.data?.status ?? 'pending_approval');
    await this.recordAction({ actionType: 'refund_requested', local, transactionId, status, metadata: { type, reason: body?.reason || 'requested_by_admin', adjustmentId: adjustment?.id ?? adjustment?.data?.id ?? null } });
    return { success: true, status, adjustment };
  }

  async retryPayment(subscriptionId: string) {
    const local = await this.getLocalSubscription(subscriptionId);
    const subscription: any = await this.paddle.getSubscription(local.paddle_subscription_id);
    const status = String(subscription?.status ?? subscription?.data?.status ?? '').toLowerCase();
    if (status !== 'past_due') {
      throw new BadRequestException('Retry Payment is only available for a past-due Paddle subscription');
    }
    // Paddle Billing controls automatic dunning/retries. The current integration has
    // no safe API operation that can arbitrarily force the same failed renewal again.
    // Return the secure payment-method URL instead of creating a duplicate transaction.
    const url =
      subscription?.managementUrls?.updatePaymentMethod ??
      subscription?.management_urls?.update_payment_method ??
      subscription?.data?.managementUrls?.updatePaymentMethod ??
      subscription?.data?.management_urls?.update_payment_method ??
      null;
    return {
      success: false,
      automaticRetryManagedByPaddle: true,
      updatePaymentMethodUrl: url,
      message: 'Paddle manages renewal retry/dunning. No duplicate transaction was created.',
    };
  }
}
