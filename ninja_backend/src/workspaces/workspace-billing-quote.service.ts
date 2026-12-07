import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

// No gateway calls or charges: existing adapters do not confirm the new monthly offer.
export class WorkspaceBillingQuoteService {
  constructor(private readonly db: DatabaseService) {}

  async createUnavailable(teamId: string, userId: string, workspaceType: string, requestKey: string) {
    return this.db.transaction(async client => {
      const access = await client.query(`SELECT t.id FROM teams t WHERE t.id=$1 AND (t.owner_id=$2 OR EXISTS (
        SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=$2 AND lower(m.status::text)='active'
        AND lower(m.role::text)='admin' AND m.workspace_billing_allowed=true)) FOR UPDATE`, [teamId,userId]);
      if (!access.rows.length) throw new ForbiddenException('Workspace billing permission required');
      const sub = await client.query(`SELECT id,provider FROM subscriptions WHERE team_id=$1 AND lower(status::text)='active' AND provider='ecuador_bank'
        ORDER BY CASE WHEN lower(status::text)='active' THEN 0 ELSE 1 END, updated_at DESC,created_at DESC LIMIT 1`, [teamId]);
      const subscription = sub.rows[0];
      if (!subscription || subscription.provider !== 'ecuador_bank') throw new BadRequestException('Active bank-paid CRM subscription required');
      await client.query(`INSERT INTO workspace_billing_quotes(team_id,requested_by,subscription_id,workspace_type,provider,request_key,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,now()+interval '10 minutes') ON CONFLICT(team_id,request_key) DO NOTHING`, [teamId,userId,subscription.id,workspaceType,subscription.provider,requestKey]);
      const result = await client.query(`SELECT id,requested_by,subscription_id,workspace_type,provider,status,expires_at,expires_at>now() AS valid
        FROM workspace_billing_quotes WHERE team_id=$1 AND request_key=$2`, [teamId,requestKey]);
      const q = result.rows[0];
      if (!q || q.requested_by!==userId || q.subscription_id!==subscription.id || q.workspace_type!==workspaceType || q.provider!==subscription.provider || !q.valid || q.status!=='unavailable') throw new BadRequestException('Quote request unavailable; use a new request key');
      return {quoteId:q.id,quoteExpiresAt:q.expires_at,workspaceId:workspaceType,provider:q.provider,currency:'USD',monthlyPriceCents:6700,billingInterval:'month',quoteStatus:'bank_checkout_locked',providerConfirmed:false,canPurchase:false,initialSubtotalCents:null,prorationCents:null,taxCents:null,amountDueTodayCents:null,nextBillingDate:null};
    });
  }
}
