import { e2eEnabled, requireE2eRun } from '../datafast/datafast-e2e-guard';
import { Injectable, Logger, ForbiddenException, BadRequestException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { EventType, EntityType } from './events/event-logger.service';

export interface TimeRange {
  startDate: Date;
  endDate: Date;
}

export interface LeadMetrics {
  total: number;
  byStatus: { [status: string]: number };
  created: number;
  converted: number;
  conversionRate: number;
  averageTimeToConvert?: number; // in days
}

export interface PropertyMetrics {
  total: number;
  byType: { sale: number; rent: number };
  byStatus: { [status: string]: number };
  published: number;
  averagePrice?: number;
  totalValue?: number;
}

export interface SubscriptionMetrics {
  total: number;
  active: number;
  cancelled: number;
  byPlan: { [planId: string]: number };
  revenue?: number;
}

export interface TeamMetrics {
  total: number;
  totalMembers: number;
  averageMembersPerTeam: number;
  activeTeams: number;
}

export interface UserMetrics {
  total: number;
  newUsers: number;
  activeUsers: number;
  byRole: { [role: string]: number };
}

export interface ActivityMetrics {
  totalEvents: number;
  eventsByType: { [eventType: string]: number };
  eventsByDay: Array<{ date: string; count: number }>;
}

export interface DashboardMetrics {
  leads: LeadMetrics;
  properties: PropertyMetrics;
  subscriptions: SubscriptionMetrics;
  teams: TeamMetrics;
  users: UserMetrics;
  activity: ActivityMetrics;
  period: {
    startDate: Date;
    endDate: Date;
  };
}

@Injectable()
export class AnalyticsService {
  private readonly logger = new Logger(AnalyticsService.name);

  constructor(private readonly db: DatabaseService) {}

  // Internal admins use the platform billing scope; customers remain team-scoped.
  async getBillingOverview(userId: string, teamId: string | null, days: number, source: string, workspaceId?: string) {
    const internal = await this.db.query(`SELECT 1 FROM internal_user_access WHERE user_id=$1 AND status='active' AND internal_role IN ('admin','super_admin')`, [userId]);
    const platform = internal.rows.length > 0;
    if (platform) teamId = null;
    let owner: string | null = null;
    if (!platform) {
      if (!teamId) throw new ForbiddenException('Active billing team required');
      const access = await this.db.query(`SELECT owner_id FROM teams t WHERE id=$1 AND (owner_id=$2 OR EXISTS (SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=$2 AND lower(m.status::text)='active' AND lower(m.role::text)='admin' AND m.workspace_billing_allowed=true))`, [teamId,userId]);
      if (!access.rows.length) throw new ForbiddenException('Billing analytics requires billing permission');
      owner = access.rows[0].owner_id;
    }
    const workspaces = (await this.db.query(`SELECT id, workspace_id AS name FROM workspace_entitlements WHERE ($1::uuid IS NULL OR team_id=$1) AND ($4::boolean OR $2::uuid=$3::uuid OR EXISTS (SELECT 1 FROM workspace_instance_members m WHERE m.team_id=workspace_entitlements.team_id AND m.workspace_instance_id=workspace_entitlements.id AND m.user_id=$2::uuid)) ORDER BY id`,[teamId,userId,owner,platform])).rows;
    if (workspaceId && !workspaces.some(w=>w.id===workspaceId)) throw new ForbiddenException('Workspace not accessible');
    const q = async (sql: string, args: any[]) => (await this.db.query(sql,args)).rows;
    // Only a verified physical test DB/run may include sandbox subscription rows.
    const e2eRun=e2eEnabled()?await requireE2eRun(this.db):null;
    const [baseSubscriptions, allTransfers, refunds, allRenewals, customers, contracts, checkoutEvents, spend, cancellations, cardPayments] = await Promise.all([
      q(`SELECT s.id,s.status,s.current_period_end AS date,s.bank_recurring_cents AS cents,s.bank_billing_period AS interval,u.first_touch_source AS source,u.first_touch_medium AS medium FROM subscriptions s JOIN teams t ON t.id=s.team_id JOIN users u ON u.id=t.owner_id WHERE ($1::uuid IS NULL OR s.team_id=$1) AND s.provider='ecuador_bank'`,[teamId]),
      q(`SELECT b.id,b.user_id,b.reference,b.status,b.offer_type,b.amount_cents AS cents,b.created_at,b.reviewed_at AS date,b.subscription_id,b.entitlement_period_end,u.first_touch_source AS source,u.first_touch_medium AS medium,
      COALESCE((SELECT o.workspace_instance_id FROM workspace_bank_orders o WHERE o.bank_transfer_id=b.id AND ($1::uuid IS NULL OR o.team_id=$1) LIMIT 1),(SELECT c.workspace_instance_id FROM workspace_recurring_cycles cy JOIN workspace_recurring_contracts c ON c.id=cy.contract_id WHERE cy.bank_transfer_id=b.id AND ($1::uuid IS NULL OR c.team_id=$1) LIMIT 1)) AS workspace_id FROM cortexa_ec_bank_transfers b JOIN users u ON u.id=b.user_id WHERE b.currency='USD' AND ($1::uuid IS NULL OR EXISTS(SELECT 1 FROM subscriptions s WHERE s.id=b.subscription_id AND ($1::uuid IS NULL OR s.team_id=$1)) OR EXISTS(SELECT 1 FROM workspace_bank_orders o WHERE o.bank_transfer_id=b.id AND ($1::uuid IS NULL OR o.team_id=$1)) OR EXISTS(SELECT 1 FROM workspace_recurring_cycles r JOIN workspace_recurring_contracts c ON c.id=r.contract_id WHERE r.bank_transfer_id=b.id AND ($1::uuid IS NULL OR c.team_id=$1)))`,[teamId]),
      q(`SELECT r.id,r.transfer_id,r.amount_cents AS cents,r.created_at AS date FROM crm_bank_refunds r JOIN cortexa_ec_bank_transfers b ON b.id=r.transfer_id WHERE EXISTS(SELECT 1 FROM subscriptions s WHERE s.id=b.subscription_id AND ($1::uuid IS NULL OR s.team_id=$1)) OR EXISTS(SELECT 1 FROM workspace_bank_orders o WHERE o.bank_transfer_id=b.id AND ($1::uuid IS NULL OR o.team_id=$1)) OR EXISTS(SELECT 1 FROM workspace_recurring_cycles cy JOIN workspace_recurring_contracts c ON c.id=cy.contract_id WHERE cy.bank_transfer_id=b.id AND ($1::uuid IS NULL OR c.team_id=$1))`,[teamId]),
      q(`SELECT r.id,r.period_start AS date,r.status,c.workspace_type,c.workspace_instance_id AS workspace_id,u.first_touch_source AS source,u.first_touch_medium AS medium FROM workspace_recurring_cycles r JOIN workspace_recurring_contracts c ON c.id=r.contract_id JOIN users u ON u.id=c.requested_by WHERE ($1::uuid IS NULL OR c.team_id=$1) AND c.provider='ecuador_bank' AND EXISTS (SELECT 1 FROM workspace_recurring_cycles prior WHERE prior.contract_id=c.id AND prior.period_start<r.period_start)`,[teamId]),
      q(`SELECT id,created_at AS date,first_touch_source AS source,first_touch_medium AS medium FROM users WHERE ($1::uuid IS NULL OR id=$1) AND NOT EXISTS (SELECT 1 FROM internal_user_access ia WHERE ia.user_id=users.id AND ia.status='active')`,[owner]),
      q(`SELECT c.id,c.status,c.next_billing_at AS date,c.monthly_cents AS cents,'monthly' AS interval,c.workspace_instance_id AS workspace_id,u.first_touch_source AS source,u.first_touch_medium AS medium FROM workspace_recurring_contracts c JOIN users u ON u.id=c.requested_by WHERE ($1::uuid IS NULL OR c.team_id=$1) AND c.provider='ecuador_bank'`,[teamId]),
      q(`SELECT e.user_id,e.started_at AS date,u.first_touch_source AS source,u.first_touch_medium AS medium FROM analytics_checkout_starts e JOIN users u ON u.id=e.user_id WHERE ($1::uuid IS NULL OR e.user_id=$1) AND NOT EXISTS (SELECT 1 FROM internal_user_access ia WHERE ia.user_id=u.id AND ia.status='active')`,[owner]),
      q(`SELECT source,spend_date::text AS day,cents FROM analytics_ad_spend_daily WHERE ($1::uuid IS NULL OR team_id=$1)`,[teamId]),
      q(`SELECT h.subscription_id,h.period_end FROM analytics_subscription_cancellations h JOIN subscriptions s ON s.id=h.subscription_id WHERE ($1::uuid IS NULL OR s.team_id=$1)`,[teamId]),
      // This is a base CRM subscription payment, not an E-commerce workspace
      // contract: workspace_id stays NULL. Renewals use datafast_renewal_id and
      // cannot qualify here. The production first-payment ledger includes skipped
      // (unattributed) events, and excludes prior-payment customers.
      q(`SELECT o.id,o.user_id,o.merchant_transaction_id AS reference,'verified' AS status,
        'regular' AS offer_type,o.amount_cents AS cents,o.created_at,p.payment_date AS date,
        s.id AS subscription_id,s.status AS subscription_status,s.current_period_end AS subscription_end,
        o.billing_period AS interval,u.first_touch_source AS source,u.first_touch_medium AS medium,
        NULL::uuid AS workspace_id,o.environment='sandbox' AS sandbox_test,
        CASE WHEN o.environment='production' THEN EXISTS(SELECT 1 FROM taboola_conversion_events t
           WHERE t.customer_id=o.user_id AND t.payment_id=o.id::text AND t.event_name='first_paid_subscription')
        ELSE EXISTS(SELECT 1 FROM datafast_e2e_tracking_events t WHERE t.run_id=$2 AND t.customer_id=o.user_id AND t.order_id=o.id) END AS first_eligible
      FROM datafast_checkout_orders o
      JOIN payments p ON p.datafast_order_id=o.id AND p.subscription_id=o.subscription_id
      JOIN subscriptions s ON s.id=o.subscription_id AND s.team_id=o.quoted_team_id AND s.provider='datafast'
      JOIN teams t ON t.id=s.team_id AND t.owner_id=o.user_id
      JOIN users u ON u.id=o.user_id
      WHERE ($1::uuid IS NULL OR s.team_id=$1)
        AND p.status IN ('succeeded','refunded') AND p.currency='USD' AND p.amount=o.amount_cents::numeric/100
        AND o.currency='USD' AND o.amount_cents>0 AND o.verified_at IS NOT NULL AND o.provider_payment_id IS NOT NULL
        AND ((o.environment='production' AND o.status='activated' AND o.result_code='000.000.000' AND o.e2e_run_id IS NULL)
          OR ($2::uuid IS NOT NULL AND o.environment='sandbox' AND o.status='verified' AND o.e2e_run_id=$2
             AND ((o.certification_phase=1 AND o.result_code='000.100.110') OR (o.certification_phase=2 AND o.result_code='000.100.112'))
             AND EXISTS(SELECT 1 FROM datafast_e2e_activations e WHERE e.run_id=$2 AND e.order_id=o.id
               AND e.user_id=o.user_id AND e.team_id=s.team_id AND e.subscription_id=s.id AND e.payment_id=p.id)))`,[teamId,e2eRun]),

    ]);
    const scopeMatch=(r:any)=>!workspaceId || r.workspace_id===workspaceId;
    const cardSubscriptions=cardPayments.map(r=>({...r,id:r.subscription_id,status:r.subscription_status,date:r.subscription_end}));
    const subscriptions=[...baseSubscriptions,...contracts,...cardSubscriptions].filter(scopeMatch);
    const transfers=[...allTransfers,...cardPayments].filter(scopeMatch);
    const renewals=allRenewals.filter(scopeMatch);
    const normalize = (v: any) => String(v || 'Unknown').trim().toLowerCase() || 'unknown';
    const channel = (r: any) => {
      const raw = normalize(r?.source).replace(/[ -]+/g,'_');
      if (raw === 'taboola') return 'taboola';
      if (['google_ads','googleads','adwords'].includes(raw) || (raw === 'google' && ['cpc','ppc','paid','paid_search','paidsearch'].includes(normalize(r?.medium)))) return 'google_ads';
      return null;
    };
    const sources = ['taboola','google_ads'];
    const match = (r: any) => source==='all' || channel(r)===source;
    const end=Date.now(), start=Math.floor(end/86400000)*86400000-(days-1)*86400000;
    const within=(v:any)=>v!=null && new Date(v).getTime()>=start && new Date(v).getTime()<=end;
    const active=subscriptions.filter(r=>match(r)&&r.status==='active'&&new Date(r.date).getTime()>end&&Number(r.cents)>0);
    const paid=transfers.filter(r=>r.status==='verified'&&r.date&&Number(r.cents)>0);
    const cash=paid.filter(r=>match(r)&&within(r.date)).map(r=>({...r,kind:'Payment',amount:Number(r.cents)/100}));
    const byId=new Map(transfers.map(r=>[r.id,r]));
    const returned=refunds.filter(r=>within(r.date)&&byId.has(r.transfer_id)&&match(byId.get(r.transfer_id))).map(r=>({...r,source:byId.get(r.transfer_id)?.source,medium:byId.get(r.transfer_id)?.medium,kind:'Refund',amount:-Number(r.cents)/100}));
    const first=new Map<string,any>();
    for(const r of [...allTransfers,...cardPayments.filter(r=>r.first_eligible)].filter(r=>r.status==='verified'&&r.date&&Number(r.cents)>0&&r.offer_type==='regular').sort((a,b)=>new Date(a.date).getTime()-new Date(b.date).getTime()||String(a.id).localeCompare(String(b.id)))) if(!first.has(r.user_id)) first.set(r.user_id,r);
    const firstPaid=Array.from(first.values()).filter(r=>scopeMatch(r)&&match(r)&&within(r.date));
    const started=new Map<string,any>();
    for(const r of transfers.filter(r=>['regular','trial'].includes(r.offer_type)).sort((a,b)=>new Date(a.created_at).getTime()-new Date(b.created_at).getTime())) if(!started.has(r.user_id)) started.set(r.user_id,{...r,date:r.created_at});
    if(!workspaceId) for(const e of checkoutEvents){const prior=started.get(e.user_id);if(!prior||new Date(e.date)<new Date(prior.date))started.set(e.user_id,{...e,id:`checkout:${e.user_id}`,status:"started"});}
    const checkout=Array.from(started.values()).filter(r=>match(r)&&within(r.date));
    const registered=workspaceId?[]:customers.filter(r=>match(r)&&within(r.date));
    const cohortIds=new Set(registered.map(r=>r.id));
    const cohortCheckout=checkout.filter(r=>cohortIds.has(r.user_id)&&registered.some(u=>u.id===r.user_id&&new Date(u.date)<=new Date(r.date)));
    const cohortPaid=firstPaid.filter(r=>cohortCheckout.some(c=>c.user_id===r.user_id&&new Date(c.date)<=new Date(r.date)));
    const incomplete=cohortCheckout.filter(r=>!cohortPaid.some(p=>p.user_id===r.user_id));
    // Historical main-plan renewal opportunities derive from verified entitlement periods.
    // A subsequent verified regular payment is evidence of renewal; no inferred cancellation.
    if(!workspaceId){
      const history=allTransfers.filter(r=>r.status==='verified'&&r.offer_type==='regular'&&r.entitlement_period_end&&r.subscription_id);
      const periods=new Map<string,any>();
      for(const r of history){const key=r.subscription_id+':'+new Date(r.entitlement_period_end).toISOString();periods.set(key,r);}
      for(const r of periods.values()){
        const date=r.entitlement_period_end;
        if(!within(date))continue;
        const next=history.find(n=>n.subscription_id===r.subscription_id&&new Date(n.entitlement_period_end)>new Date(date)&&new Date(n.date)<=new Date(end));
        renewals.push({...r,id:'main:'+r.id,date,status:next?'paid':cancellations.some(c=>c.subscription_id===r.subscription_id&&new Date(c.period_end).getTime()===new Date(date).getTime())?'void':'pending'});
      }
    }
    const attention=transfers.filter(r=>match(r)&&['pending_review','awaiting_transfer','rejected'].includes(r.status));
    const due=renewals.filter(r=>match(r)&&within(r.date));
    const records={subscriptions:active,cash:[...cash,...returned],attention,registered,checkout:cohortCheckout,cohortPaid,incomplete,firstPaid,renewed:due.filter(r=>r.status==='paid'),awaiting:due.filter(r=>['pending','failed'].includes(r.status)),canceled:due.filter(r=>r.status==='void')};
    const mrr=active.reduce((n,r)=>n+Number(r.cents)/(r.interval==='annual'?1200:100),0);
    const acquisition=sources.filter(s=>source==='all'||source===s).map(s=>{
      const count=firstPaid.filter(r=>channel(r)===s).length;
      // Daily spend is only comparable for complete UTC days; use matching full-day range.
      const daysExpected=new Set<string>();
      for(let t=Math.ceil(start/86400000)*86400000;t+86400000<=end;t+=86400000)daysExpected.add(new Date(t).toISOString().slice(0,10));
      const entries=spend.filter(r=>(channel(r)===s || (s==='google_ads' && normalize(r.source)==='google'))&&daysExpected.has(r.day));
      const complete=!platform&&!workspaceId&&daysExpected.size>0&&entries.length===daysExpected.size&&new Set(entries.map(r=>r.day)).size===daysExpected.size;
      const adSpend=complete?entries.reduce((n,r)=>n+Number(r.cents)/100,0):null;
      const comparablePaid=firstPaid.filter(r=>channel(r)===s&&daysExpected.has(new Date(r.date).toISOString().slice(0,10))).length;
      return {source:s,firstPaid:count,adSpend,cpa:adSpend!==null&&comparablePaid>0?adSpend/comparablePaid:null};
    });
    return {sandboxTest:!!e2eRun,scope:workspaceId?'Workspace billing':platform?'All teams billing':'Team billing',platform,workspaces,workspaceId:workspaceId||null,funnelAvailable:!workspaceId,sources,records,mrr,arr:mrr*12,netCash:records.cash.reduce((n,r)=>n+r.amount,0),attentionAmount:attention.reduce((n,r)=>n+Number(r.cents)/100,0),acquisition,start:new Date(start).toISOString(),end:new Date(end).toISOString()};
  }


  /** Command Center uses the same team-scoped persisted tables as Analytics V2.
   * Missing sources are null, not invented zeros. No workspace membership bypass.
   */
  async getCommandCenter(teamId: string, days: number) {
    const end = new Date();
    const start = new Date(end.getTime() - days * 86400000);
    const args = [teamId, start, end];
    const [tasks, taskTotals, aiTotals, aiHistory, messages, automation, series] = await Promise.all([
      this.db.query(`SELECT id, title AS name, status, task_type AS "taskType",
        due_date AS "dueDate", assigned_to AS "assigneeId", created_at AS "createdAt"
        FROM team_tasks WHERE team_id=$1
        AND lower(coalesce(status,'')) NOT IN ('completed','done','cancelled','canceled','closed')
        ORDER BY due_date ASC NULLS LAST, created_at DESC LIMIT 500`, [teamId]),
      this.db.query(`SELECT count(*)::int AS open,
        count(*) FILTER (WHERE due_date < now())::int AS overdue,
        count(*) FILTER (WHERE due_date <= now() AND
          (lower(coalesce(task_type,'')) LIKE '%follow%up%' OR lower(title) LIKE '%follow%up%'))::int AS followups_due
        FROM team_tasks WHERE team_id=$1 AND lower(coalesce(status,'')) NOT IN
        ('completed','done','cancelled','canceled','closed')`, [teamId]),
      this.db.query(`SELECT
        count(*) FILTER (WHERE lower(coalesce(outcome,'completed')) IN ('completed','success','succeeded'))::int AS completed,
        count(*) FILTER (WHERE lower(coalesce(outcome,'')) IN ('failed','error'))::int AS failed
        FROM ai_activity WHERE team_id=$1 AND created_at >= $2 AND created_at < $3`, args),
      this.db.query(`SELECT a.id, a.action, a.channel, a.outcome, a.created_at AS "createdAt",
        a.lead_id AS "leadId", l.name AS "leadName"
        FROM ai_activity a LEFT JOIN leads l ON l.id=a.lead_id AND l.team_id=a.team_id
        WHERE a.team_id=$1 AND a.created_at >= $2 AND a.created_at < $3
        ORDER BY a.created_at DESC LIMIT 100`, args),
      this.db.query(`SELECT
        count(*) FILTER (WHERE lower(trim(m.channel)) IN ('call','calls','phone','voice','voice_call','phone_call'))::int AS calls,
        count(*) FILTER (WHERE lower(trim(m.channel))='whatsapp')::int AS whatsapp,
        count(*) FILTER (WHERE lower(trim(m.channel))='email')::int AS email,
        count(*) FILTER (WHERE lower(trim(m.channel)) IN ('website_chat','web_chat','webchat','website chat','live_chat','site_chat','chat_widget'))::int AS "websiteChat"
        FROM lead_messages m JOIN leads l ON l.id=m.lead_id
        WHERE l.team_id=$1 AND m.created_at >= $2 AND m.created_at < $3`, args),
      this.db.query(`SELECT
        count(*) FILTER (WHERE lower(status) IN ('applied','completed','success'))::int AS successful,
        count(*) FILTER (WHERE lower(status) IN ('failed','error'))::int AS failed,
        count(*) FILTER (WHERE lower(status) IN ('pending','awaiting_approval','needs_attention'))::int AS "needsAttention"
        FROM mkt_automation_runs WHERE team_id=$1 AND created_at >= $2 AND created_at < $3`, args),
      this.db.query(`SELECT d.day::date::text AS date,
        (SELECT count(*)::int FROM lead_messages m JOIN leads l ON l.id=m.lead_id
          WHERE l.team_id=$1 AND m.created_at >= d.day AND m.created_at < d.day+interval '1 day') AS conversations,
        (SELECT count(*)::int FROM appointments a WHERE a.team_id=$1
          AND a.created_at >= d.day AND a.created_at < d.day+interval '1 day') AS appointments,
        (SELECT count(*)::int FROM team_tasks t WHERE t.team_id=$1 AND lower(t.status) IN ('completed','done')
          AND t.completed_at >= d.day AND t.completed_at < d.day+interval '1 day') AS "completedTasks"
        FROM generate_series($2::date, ($3::date - interval '1 day')::date, interval '1 day') d(day)
        ORDER BY d.day`, args),
    ]);
    const rows = tasks.rows;
    return {
      period: { days, start: start.toISOString(), end: end.toISOString() },
      tasks: {
        rows,
        open: taskTotals.rows[0].open,
        overdue: taskTotals.rows[0].overdue,
        followups_due: taskTotals.rows[0].followups_due,
        truncated: rows.length === 500,
      },
      ai: { completed: aiTotals.rows[0].completed, failed: aiTotals.rows[0].failed, history: aiHistory.rows },
      channels: messages.rows[0],
      automation: automation.rows[0],
      activity: { series: series.rows },
    };
  }

  /**
   * Aggregate from persisted CRM records. All queries are restricted to the
   * authenticated team. Null denotes a metric with no reliable source.
   */
  async getOverviewV2(teamId: string, days: number, workspaceId?: string, offsetDays = 0) {
    const end = new Date(Date.now() - offsetDays * 86400000);
    const start = new Date(end.getTime() - days * 86400000);
    const params: any[] = [teamId, start, end];
    if (workspaceId) params.push(workspaceId);
    const scoped = (alias: string) => workspaceId ? ` AND ${alias}.workspace_id = $4` : '';
    const q = async (sql: string, args: any[] = params) =>
      (await this.db.query(sql, args)).rows;
    // Every lead-linked message is restricted by the lead's team and workspace.
    const [contacts, leads, appointments, messages, responses, ai, automation, leadFollowups, teamFollowups, members, series] =
      await Promise.all([
        q(`SELECT count(*)::int AS total FROM contacts c WHERE c.team_id=$1 AND c.created_at >= $2 AND c.created_at < $3${scoped('c')}`),
        q(`SELECT count(*)::int AS total FROM leads l WHERE l.team_id=$1 AND l.created_at >= $2 AND l.created_at < $3${scoped('l')}`),
        q(`SELECT count(*)::int AS booked,
             count(*) FILTER (WHERE lower(a.status)='completed')::int AS completed,
             count(*) FILTER (WHERE lower(a.status) IN ('cancelled','canceled'))::int AS canceled,
             count(*) FILTER (WHERE lower(a.status) IN ('no_show','no-show'))::int AS no_show,
             count(DISTINCT a.lead_id) FILTER (WHERE a.lead_id IS NOT NULL AND EXISTS (SELECT 1 FROM leads l WHERE l.id=a.lead_id AND l.team_id=$1 AND l.created_at >= $2 AND l.created_at < $3))::int AS booked_leads
           FROM appointments a WHERE a.team_id=$1 AND a.created_at >= $2 AND a.created_at < $3${scoped('a')}`),
        q(`SELECT count(DISTINCT m.lead_id)::int AS handled,
             count(*) FILTER (WHERE lower(m.channel)='whatsapp')::int AS whatsapp,
             count(*) FILTER (WHERE lower(m.channel)='email')::int AS email,
             count(*) FILTER (WHERE lower(trim(m.channel)) IN ('call','calls','phone','voice','voice_call','phone_call'))::int AS calls,
             count(*) FILTER (WHERE lower(trim(m.channel)) IN ('website_chat','web_chat','webchat','website chat','live_chat','site_chat','chat_widget'))::int AS website_chat
           FROM lead_messages m JOIN leads l ON l.id=m.lead_id
           WHERE l.team_id=$1 AND m.created_at >= $2 AND m.created_at < $3${scoped('l')}`),
        q(`WITH first_inbound AS (
             SELECT DISTINCT ON (m.lead_id) m.lead_id,m.created_at AS received_at
             FROM lead_messages m JOIN leads l ON l.id=m.lead_id
             WHERE l.team_id=$1 AND m.direction='inbound' AND m.created_at >= $2 AND m.created_at < $3${scoped('l')}
             ORDER BY m.lead_id,m.created_at
           )
           SELECT round(avg(extract(epoch FROM (r.responded_at - i.received_at))/60)::numeric,1) AS minutes
           FROM first_inbound i JOIN LATERAL (
             SELECT min(m.created_at) AS responded_at FROM lead_messages m
             WHERE m.lead_id=i.lead_id AND m.direction='outbound' AND m.created_at >= i.received_at
           ) r ON r.responded_at IS NOT NULL`),
        q(`SELECT count(*) FILTER (WHERE lower(coalesce(outcome,'')) IN ('success','completed','succeeded'))::int AS successful,
             count(*) FILTER (WHERE lower(coalesce(outcome,'')) IN ('failed','error'))::int AS failed
           FROM ai_activity ai WHERE ai.team_id=$1 AND ai.created_at >= $2 AND ai.created_at < $3${scoped('ai')}`),
        // Automation runs do not have workspace_id; never attribute team totals to a workspace.
        workspaceId ? Promise.resolve(null) :
          q(`SELECT count(*) FILTER (WHERE status='applied')::int AS successful,
               count(*) FILTER (WHERE status IN ('failed','error'))::int AS failed,
               count(*) FILTER (WHERE status IN ('pending','awaiting_approval'))::int AS awaiting_approval
             FROM mkt_automation_runs WHERE team_id=$1 AND created_at >= $2 AND created_at < $3`,params.slice(0,3)),
        q(`SELECT count(*) FILTER (WHERE f.due_date >= $2 AND f.due_date < $3)::int AS due,
             count(*) FILTER (WHERE f.completed_at >= $2 AND f.completed_at < $3 AND f.due_date IS NOT NULL AND f.completed_at <= f.due_date)::int AS on_time,
             count(*) FILTER (WHERE f.completed_at >= $2 AND f.completed_at < $3 AND f.due_date IS NOT NULL AND f.completed_at > f.due_date)::int AS late,
             count(*) FILTER (WHERE f.due_date >= $2 AND f.due_date < $3 AND f.due_date < now() AND f.status NOT IN ('completed','cancelled'))::int AS missed
           FROM lead_tasks f JOIN leads l ON l.id=f.lead_id AND l.team_id=f.team_id AND l.workspace_instance_id IS NOT DISTINCT FROM f.workspace_instance_id
           WHERE l.team_id=$1${scoped('l')}`),
        workspaceId ? Promise.resolve(null) :
          q(`SELECT count(*) FILTER (WHERE t.due_date >= $2 AND t.due_date < $3 AND lower(t.task_type) IN ('follow_up','follow-up','followup'))::int AS due,
               count(*) FILTER (WHERE t.completed_at >= $2 AND t.completed_at < $3 AND t.due_date IS NOT NULL AND t.completed_at <= t.due_date AND lower(t.task_type) IN ('follow_up','follow-up','followup'))::int AS on_time,
               count(*) FILTER (WHERE t.completed_at >= $2 AND t.completed_at < $3 AND t.due_date IS NOT NULL AND t.completed_at > t.due_date AND lower(t.task_type) IN ('follow_up','follow-up','followup'))::int AS late,
               count(*) FILTER (WHERE t.due_date >= $2 AND t.due_date < $3 AND t.due_date < now() AND t.status NOT IN ('completed','cancelled') AND lower(t.task_type) IN ('follow_up','follow-up','followup'))::int AS missed
             FROM team_tasks t WHERE t.team_id=$1`,params.slice(0,3)),
        q(`SELECT tm.user_id AS id,coalesce(u.name,u.email) AS name,
             (SELECT count(*)::int FROM lead_tasks lt JOIN leads l ON l.id=lt.lead_id AND l.team_id=lt.team_id AND l.workspace_instance_id IS NOT DISTINCT FROM lt.workspace_instance_id
              WHERE l.team_id=$1 AND lt.assigned_to=tm.user_id AND lt.status='completed'
                AND lt.completed_at >= $2 AND lt.completed_at < $3${scoped('l')}) AS tasks_completed,
             (SELECT count(*)::int FROM lead_messages m JOIN leads l ON l.id=m.lead_id
              WHERE l.team_id=$1 AND l.assigned_to=tm.user_id
                AND m.created_at >= $2 AND m.created_at < $3${scoped('l')}) AS conversations_handled,
             (SELECT round(avg(extract(epoch FROM (reply.responded_at - inbound.received_at))/60)::numeric,1)
              FROM (SELECT DISTINCT ON (m.lead_id) m.lead_id,m.created_at AS received_at
                    FROM lead_messages m JOIN leads l ON l.id=m.lead_id
                    WHERE l.team_id=$1 AND l.assigned_to=tm.user_id AND m.direction='inbound'
                      AND m.created_at >= $2 AND m.created_at < $3${scoped('l')}
                    ORDER BY m.lead_id,m.created_at) inbound
              JOIN LATERAL (SELECT min(m.created_at) AS responded_at FROM lead_messages m
                            WHERE m.lead_id=inbound.lead_id AND m.direction='outbound'
                              AND m.created_at >= inbound.received_at) reply
              ON reply.responded_at IS NOT NULL) AS avg_response_minutes,
             (SELECT round(100.0 * count(*) FILTER (WHERE lt.completed_at <= lt.due_date)
                      / nullif(count(*),0),1)
              FROM lead_tasks lt JOIN leads l ON l.id=lt.lead_id AND l.team_id=lt.team_id AND l.workspace_instance_id IS NOT DISTINCT FROM lt.workspace_instance_id
              WHERE l.team_id=$1 AND lt.assigned_to=tm.user_id AND lt.status='completed'
                AND lt.completed_at >= $2 AND lt.completed_at < $3 AND lt.due_date IS NOT NULL${scoped('l')}) AS followup_completion
           FROM team_members tm JOIN users u ON u.id=tm.user_id
           WHERE tm.team_id=$1 AND tm.status='active' ORDER BY name`),
        q(`SELECT d.day::date::text AS date,
             (SELECT count(*)::int FROM lead_messages m JOIN leads l ON l.id=m.lead_id
              WHERE l.team_id=$1 AND m.created_at >= d.day AND m.created_at < d.day+interval '1 day'${scoped('l')}) AS conversations,
             (SELECT count(*)::int FROM appointments a WHERE a.team_id=$1 AND a.created_at >= d.day
              AND a.created_at < d.day+interval '1 day'${scoped('a')}) AS appointments,
             (SELECT count(*)::int FROM ai_activity ai WHERE ai.team_id=$1 AND ai.created_at >= d.day
              AND ai.created_at < d.day+interval '1 day'${scoped('ai')}) AS ai_actions
           FROM generate_series($2::date,($3::date - interval '1 day')::date,interval '1 day') AS d(day) ORDER BY d.day`)
      ]);
    const follow = {
      dueInPeriod: leadFollowups[0].due + (teamFollowups?.[0]?.due || 0),
      completedOnTime: leadFollowups[0].on_time + (teamFollowups?.[0]?.on_time || 0),
      completedLate: leadFollowups[0].late + (teamFollowups?.[0]?.late || 0),
      missed: leadFollowups[0].missed + (teamFollowups?.[0]?.missed || 0)
    };
    const auto = automation?.[0] || null;
    const denominator = auto ? auto.successful + auto.failed : 0;
    const leadTotal = leads[0].total;
    return {
      period:{startDate:start.toISOString(),endDate:end.toISOString(),days},
      metrics:{
        newContacts:contacts[0].total,conversationsHandled:messages[0].handled,
        appointmentsBooked:appointments[0].booked,aiActionsCompleted:ai[0].successful,
        averageFirstResponse:responses[0].minutes === null ? null : Number(responses[0].minutes),
        bookingRate:leadTotal ? Math.round(appointments[0].booked_leads * 10000 / leadTotal)/100 : null,
        followupCompletion:(follow.completedOnTime + follow.completedLate) ?
          Math.round(follow.completedOnTime*10000/(follow.completedOnTime+follow.completedLate))/100 : null,
        automationSuccess:denominator ? Math.round(auto.successful*10000/denominator)/100 : null
      },
      activity:{series},
      channels:{calls:messages[0].calls,whatsapp:messages[0].whatsapp,email:messages[0].email,websiteChat:messages[0].website_chat},
      appointments:{booked:appointments[0].booked,completed:appointments[0].completed,
        canceled:appointments[0].canceled,noShow:appointments[0].no_show},
      followups:follow,
      aiAutomation:auto ? {successful:auto.successful,failed:auto.failed,awaitingApproval:auto.awaiting_approval} :
        {successful:null,failed:null,awaitingApproval:null},
      teamPerformance:members.map((m:any)=>({id:m.id,name:m.name,conversationsHandled:m.conversations_handled,
        tasksCompleted:m.tasks_completed,averageFirstResponse:m.avg_response_minutes === null ? null : Number(m.avg_response_minutes),
        followupCompletion:m.followup_completion === null ? null : Number(m.followup_completion)})),
      coverage:{calls:'lead_messages.channel',websiteChat:'lead_messages.channel',automationWorkspace:!workspaceId,
        followups:workspaceId?'lead_tasks_only':'lead_tasks_and_team_tasks',
        responseTime:'first_inbound_to_first_outbound',bookingRate:'booked_leads_over_new_leads'}
    };
  }

  async getOverviewInsights(teamId: string, days: number, workspaceId?: string, offsetDays = 0) {
    const data = await this.getOverviewV2(teamId,days,workspaceId,offsetDays);
    // Deterministic, sourced insights; not presented as LLM-generated analysis.
    return {period:data.period,metrics:data.metrics,coverage:data.coverage};
  }

  /**
   * Get lead metrics for a time range.
   * Scope: when teamId is set, filter by team_id; when teamId is null and userId is set, filter by created_by (same as CRM summary).
   */
  async getLeadMetrics(
    teamId: string | null,
    userId: string | null,
    timeRange?: TimeRange,
  ): Promise<LeadMetrics> {
    const startDate = timeRange?.startDate || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const endDate = timeRange?.endDate || new Date();

    let query: string;
    let params: any[];

    // Contacted: match Leads page — count leads with last_contacted_at set (or status = 'contacted')
    const contactedFilter = `(last_contacted_at IS NOT NULL OR status = 'contacted')`;
    if (teamId) {
      query = `
        SELECT 
          COUNT(*) as total,
          COUNT(*) FILTER (WHERE status = 'new') as new_count,
          COUNT(*) FILTER (WHERE ${contactedFilter}) as contacted_count,
          COUNT(*) FILTER (WHERE status = 'qualified') as qualified_count,
          COUNT(*) FILTER (WHERE status = 'converted') as converted_count,
          COUNT(*) FILTER (WHERE status = 'lost') as lost_count,
          COUNT(*) FILTER (WHERE created_at >= $1 AND created_at <= $2) as created_in_period
        FROM leads
        WHERE team_id = $3
      `;
      params = [startDate, endDate, teamId];
    } else if (userId) {
      query = `
        SELECT 
          COUNT(*) as total,
          COUNT(*) FILTER (WHERE status = 'new') as new_count,
          COUNT(*) FILTER (WHERE ${contactedFilter}) as contacted_count,
          COUNT(*) FILTER (WHERE status = 'qualified') as qualified_count,
          COUNT(*) FILTER (WHERE status = 'converted') as converted_count,
          COUNT(*) FILTER (WHERE status = 'lost') as lost_count,
          COUNT(*) FILTER (WHERE created_at >= $1 AND created_at <= $2) as created_in_period
        FROM leads
        WHERE created_by = $3
      `;
      params = [startDate, endDate, userId];
    } else {
      query = `
        SELECT 
          COUNT(*) as total,
          COUNT(*) FILTER (WHERE status = 'new') as new_count,
          COUNT(*) FILTER (WHERE ${contactedFilter}) as contacted_count,
          COUNT(*) FILTER (WHERE status = 'qualified') as qualified_count,
          COUNT(*) FILTER (WHERE status = 'converted') as converted_count,
          COUNT(*) FILTER (WHERE status = 'lost') as lost_count,
          COUNT(*) FILTER (WHERE created_at >= $1 AND created_at <= $2) as created_in_period
        FROM leads
        WHERE 1=1
      `;
      params = [startDate, endDate];
    }

    const { rows } = await this.db.query(query, params);

    const row = rows[0];
    const total = parseInt(row.total) || 0;
    const converted = parseInt(row.converted_count) || 0;
    const created = parseInt(row.created_in_period) || 0;

    return {
      total,
      byStatus: {
        new: parseInt(row.new_count) || 0,
        contacted: parseInt(row.contacted_count) || 0,
        qualified: parseInt(row.qualified_count) || 0,
        converted,
        lost: parseInt(row.lost_count) || 0,
      },
      created,
      converted,
      conversionRate: total > 0 ? (converted / total) * 100 : 0,
    };
  }

  /**
   * Get property metrics for a time range
   */
  async getPropertyMetrics(teamId: string | null, timeRange?: TimeRange): Promise<PropertyMetrics> {
    let query = `
      SELECT 
        COUNT(*) as total,
        COUNT(*) FILTER (WHERE type = 'sale') as sale_count,
        COUNT(*) FILTER (WHERE type = 'rent') as rent_count,
        COUNT(*) FILTER (WHERE status = 'published') as published_count,
        COUNT(*) FILTER (WHERE status = 'draft') as draft_count,
        COUNT(*) FILTER (WHERE status = 'sold') as sold_count,
        COUNT(*) FILTER (WHERE status = 'rented') as rented_count,
        AVG(price) FILTER (WHERE price IS NOT NULL) as avg_price,
        SUM(price) FILTER (WHERE price IS NOT NULL) as total_value
      FROM properties
      WHERE ($1::uuid IS NULL OR team_id = $1)
    `;

    const { rows } = await this.db.query(query, [teamId || null]);
    const row = rows[0];

    return {
      total: parseInt(row.total) || 0,
      byType: {
        sale: parseInt(row.sale_count) || 0,
        rent: parseInt(row.rent_count) || 0,
      },
      byStatus: {
        draft: parseInt(row.draft_count) || 0,
        published: parseInt(row.published_count) || 0,
        sold: parseInt(row.sold_count) || 0,
        rented: parseInt(row.rented_count) || 0,
        archived: 0,
      },
      published: parseInt(row.published_count) || 0,
      averagePrice: parseFloat(row.avg_price) || undefined,
      totalValue: parseFloat(row.total_value) || undefined,
    };
  }

  /**
   * Get subscription metrics
   */
  async getSubscriptionMetrics(teamId: string | null): Promise<SubscriptionMetrics> {
    let query = `
      SELECT 
        COUNT(*) as total,
        COUNT(*) FILTER (WHERE status = 'active') as active_count,
        COUNT(*) FILTER (WHERE status = 'cancelled') as cancelled_count
      FROM subscriptions
      WHERE ($1::uuid IS NULL OR team_id = $1)
    `;

    const { rows } = await this.db.query(query, [teamId || null]);
    const row = rows[0];

    // Get subscription count by plan
    const planQuery = `
      SELECT plan_id, COUNT(*) as count
      FROM subscriptions
      WHERE ($1::uuid IS NULL OR team_id = $1)
      GROUP BY plan_id
    `;
    const { rows: planRows } = await this.db.query(planQuery, [teamId || null]);

    const byPlan: { [planId: string]: number } = {};
    planRows.forEach((r: any) => {
      byPlan[r.plan_id] = parseInt(r.count);
    });

    return {
      total: parseInt(row.total) || 0,
      active: parseInt(row.active_count) || 0,
      cancelled: parseInt(row.cancelled_count) || 0,
      byPlan,
    };
  }

  /**
   * Get team metrics
   */
  async getTeamMetrics(teamId: string | null): Promise<TeamMetrics> {
    let query = `
      SELECT 
        COUNT(DISTINCT t.id) as total_teams,
        COUNT(DISTINCT u.id) as total_members,
        COUNT(DISTINCT CASE WHEN s.status = 'active' THEN t.id END) as active_teams
      FROM teams t
      LEFT JOIN users u ON u.team_id = t.id
      LEFT JOIN subscriptions s ON s.team_id = t.id
      WHERE ($1::uuid IS NULL OR t.id = $1)
    `;

    const { rows } = await this.db.query(query, [teamId || null]);
    const row = rows[0];

    const totalTeams = parseInt(row.total_teams) || 0;
    const totalMembers = parseInt(row.total_members) || 0;

    return {
      total: totalTeams,
      totalMembers,
      averageMembersPerTeam: totalTeams > 0 ? totalMembers / totalTeams : 0,
      activeTeams: parseInt(row.active_teams) || 0,
    };
  }

  /**
   * Get user metrics
   */
  async getUserMetrics(teamId: string | null, timeRange?: TimeRange): Promise<UserMetrics> {
    const startDate = timeRange?.startDate || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const endDate = timeRange?.endDate || new Date();

    let query = `
      SELECT 
        COUNT(*) as total,
        COUNT(*) FILTER (WHERE created_at >= $1 AND created_at <= $2) as new_users,
        COUNT(DISTINCT CASE WHEN u.id IN (
          SELECT DISTINCT user_id FROM events 
          WHERE created_at >= $1 AND created_at <= $2
        ) THEN u.id END) as active_users
      FROM users u
      WHERE ($3::uuid IS NULL OR u.team_id = $3)
    `;

    const { rows } = await this.db.query(query, [startDate, endDate, teamId || null]);
    const row = rows[0];

    // Get users by role
    const roleQuery = `
      SELECT role, COUNT(*) as count
      FROM users
      WHERE ($1::uuid IS NULL OR team_id = $1)
      GROUP BY role
    `;
    const { rows: roleRows } = await this.db.query(roleQuery, [teamId || null]);

    const byRole: { [role: string]: number } = {};
    roleRows.forEach((r: any) => {
      byRole[r.role] = parseInt(r.count);
    });

    return {
      total: parseInt(row.total) || 0,
      newUsers: parseInt(row.new_users) || 0,
      activeUsers: parseInt(row.active_users) || 0,
      byRole,
    };
  }

  /**
   * Get activity metrics from events
   */
  async getActivityMetrics(teamId: string | null, timeRange?: TimeRange): Promise<ActivityMetrics> {
    const startDate = timeRange?.startDate || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const endDate = timeRange?.endDate || new Date();

    // Total events
    let query = `
      SELECT COUNT(*) as total
      FROM events
      WHERE created_at >= $1 AND created_at <= $2
        AND ($3::uuid IS NULL OR team_id = $3)
    `;
    const { rows: totalRows } = await this.db.query(query, [startDate, endDate, teamId || null]);
    const totalEvents = parseInt(totalRows[0].total) || 0;

    // Events by type
    query = `
      SELECT event_type, COUNT(*) as count
      FROM events
      WHERE created_at >= $1 AND created_at <= $2
        AND ($3::uuid IS NULL OR team_id = $3)
      GROUP BY event_type
      ORDER BY count DESC
    `;
    const { rows: typeRows } = await this.db.query(query, [startDate, endDate, teamId || null]);

    const eventsByType: { [eventType: string]: number } = {};
    typeRows.forEach((r: any) => {
      eventsByType[r.event_type] = parseInt(r.count);
    });

    // Events by day
    query = `
      SELECT 
        DATE(created_at) as date,
        COUNT(*) as count
      FROM events
      WHERE created_at >= $1 AND created_at <= $2
        AND ($3::uuid IS NULL OR team_id = $3)
      GROUP BY DATE(created_at)
      ORDER BY date ASC
    `;
    const { rows: dayRows } = await this.db.query(query, [startDate, endDate, teamId || null]);

    const eventsByDay = dayRows.map((r: any) => ({
      date: r.date.toISOString().split('T')[0],
      count: parseInt(r.count),
    }));

    return {
      totalEvents,
      eventsByType,
      eventsByDay,
    };
  }

  /**
   * Get comprehensive dashboard metrics
   */
  async getDashboardMetrics(
    userId: string,
    userRole: string,
    teamId: string | null,
    timeRange?: TimeRange,
  ): Promise<DashboardMetrics> {
    // Admin: all leads; else team scope or user scope (created_by) to match CRM summary
    const effectiveTeamId = userRole === 'admin' ? null : teamId;
    const effectiveUserId = userRole === 'admin' ? null : (effectiveTeamId ? null : userId);

    const [leads, properties, subscriptions, teams, users, activity] = await Promise.all([
      this.getLeadMetrics(effectiveTeamId, effectiveUserId, timeRange),
      this.getPropertyMetrics(effectiveTeamId, timeRange),
      this.getSubscriptionMetrics(effectiveTeamId),
      this.getTeamMetrics(effectiveTeamId),
      this.getUserMetrics(effectiveTeamId, timeRange),
      this.getActivityMetrics(effectiveTeamId, timeRange),
    ]);

    const startDate = timeRange?.startDate || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const endDate = timeRange?.endDate || new Date();

    return {
      leads,
      properties,
      subscriptions,
      teams,
      users,
      activity,
      period: {
        startDate,
        endDate,
      },
    };
  }
}

