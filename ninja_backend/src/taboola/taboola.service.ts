import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import type { PoolClient } from 'pg';

export function validTaboolaClick(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9_.~:+\/-]{1,512}$/.test(value) && value !== 'click_id' ? value : null;
}

// Called only inside the verified base-subscription approval transaction.
export async function recordBankFirstPayment(client: PoolClient, userId: string, paymentId: string) {
  await client.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [userId]);
  // Freeze attribution on the verified order. Record even unattributed first payments.
  await client.query(`INSERT INTO taboola_conversion_events(customer_id,event_name,payment_id,click_id,status)
    SELECT u.id,'first_paid_subscription',$2,b.taboola_click_id,
      CASE WHEN b.taboola_click_id IS NULL OR char_length(b.taboola_click_id) NOT BETWEEN 1 AND 512 OR b.taboola_click_id !~ '^[A-Za-z0-9_.~:+/-]+$' OR b.taboola_click_id='click_id' THEN 'skipped' ELSE 'pending' END
    FROM users u JOIN cortexa_ec_bank_transfers b ON b.user_id=u.id AND b.id::text=$2
    WHERE u.id=$1 AND b.status='verified' AND b.reviewed_at IS NOT NULL AND b.subscription_id IS NOT NULL AND b.bank_transaction_reference IS NOT NULL AND b.currency='USD' AND b.offer_type='regular' AND b.amount_cents>0 AND b.billing_period IN ('monthly','annual')
    AND NOT EXISTS (SELECT 1 FROM cortexa_ec_bank_transfers b WHERE b.user_id=u.id AND b.id::text<>$2 AND b.offer_type='regular' AND b.status='verified' AND b.amount_cents>0 AND b.billing_period IN ('monthly','annual'))
    AND NOT EXISTS (SELECT 1 FROM nuvei_transactions n WHERE n.user_id=u.id AND n.amount>0 AND n.status IN ('success','refunded','partially_refunded') AND (n.kind='recurring' OR (n.kind='activation' AND EXISTS (SELECT 1 FROM nuvei_subscriptions ns WHERE ns.id=n.subscription_id AND ns.plan_key IN ('solo-paid','ecommerce')))))
    AND NOT EXISTS (SELECT 1 FROM payments p JOIN subscriptions s ON s.id=p.subscription_id JOIN teams t ON t.id=s.team_id WHERE t.owner_id=u.id AND p.amount>0 AND p.status IN ('succeeded','refunded'))
    ON CONFLICT(customer_id,event_name) DO NOTHING`, [userId,paymentId]);
}

@Injectable()
export class TaboolaService {
  private readonly logger = new Logger(TaboolaService.name);
  constructor(private readonly db: DatabaseService) {}

  @Interval(30000)
  async deliver(): Promise<void> {
    if (process.env.TABOOLA_S2S_ENABLED !== 'true') return;
    try {
      // A crashed worker may already have sent the request. Never auto-retry it.
      await this.db.query(`UPDATE taboola_conversion_events SET status='unknown',last_response='Worker interrupted; reconcile before retry' WHERE status='sending' AND attempted_at < now()-interval '5 minutes'`);
      const event = await this.db.transaction(async client => {
        const result = await client.query(`UPDATE taboola_conversion_events e SET status='sending',attempt_count=attempt_count+1,attempted_at=now()
          WHERE (customer_id,event_name)=(SELECT customer_id,event_name FROM taboola_conversion_events WHERE status='pending' AND attempt_count<5 ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
        return result.rows[0];
      });
      if (!event) return;
      let status = 'unknown';
      let response = 'Transport outcome uncertain; reconcile before retry';
      const click = validTaboolaClick(event.click_id);
      if (!click) { status='failed'; response='Invalid click ID; no request sent'; }
      else {
        try {
          const url = new URL('https://trc.taboola.com/actions-handler/log/3/s2s-action');
          url.searchParams.set('click-id',click);
          url.searchParams.set('name','first_paid_subscription');
          const result = await fetch(url, {method:'GET',redirect:'error',signal:AbortSignal.timeout(10000)});
          // Do not persist response bodies that may echo attribution identifiers.
          response = `HTTP ${result.status}`;
          status = result.ok ? 'sent' : result.status >= 500 ? 'unknown' : 'failed';
          await result.body?.cancel().catch(()=>{});
        } catch { /* ambiguous network failures remain unknown */ }
      }
      await this.db.query(`UPDATE taboola_conversion_events SET status=$3,last_response=$4,sent_at=CASE WHEN $3='sent' THEN now() ELSE NULL END WHERE customer_id=$1 AND event_name=$2 AND status='sending'`,[event.customer_id,event.event_name,status,response]);
    } catch { this.logger.warn('Taboola delivery worker failed; inspect conversion ledger'); }
  }
}
