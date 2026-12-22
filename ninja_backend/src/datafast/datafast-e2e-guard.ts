import { ConflictException, ServiceUnavailableException, ForbiddenException } from '@nestjs/common';
import type { PoolClient } from 'pg';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function e2eEnabled(): boolean { return process.env.DATAFAST_E2E_ENABLED === 'true'; }

type Queryable = {query: (sql:string,params?:any[])=>Promise<any>};
/** Require explicit sandbox-only flags, the exact test database, and an
 * operator-provisioned run marker. An existing, nonstandard DB name is permitted
 * only with explicit env opt-in AND a TEST-ONLY marker in that very database.
 * No marker is created by the migration; never use this mode on production data. */
export async function requireE2eRun(db: Queryable): Promise<string> {
  const run=process.env.DATAFAST_E2E_RUN_ID||'', name=process.env.DATAFAST_E2E_DB_NAME||'';
  const dedicated=/^cortexa_datafast_e2e_[a-z0-9_]+$/.test(name);
  const existingTestOnly=!dedicated && process.env.DATAFAST_E2E_ALLOW_EXISTING_TEST_DB==='true' && /^[a-z0-9_]{1,63}$/.test(name);
  if (!e2eEnabled() || process.env.DATAFAST_ENV!=='sandbox' ||
      process.env.DATAFAST_ENABLED!=='true' || process.env.DATAFAST_PHASE1_ENABLED!=='true' ||
      !UUID.test(run) || !(dedicated || existingTestOnly) ||
      ['DATAFAST_PRODUCTION_APPROVED','DATAFAST_PRODUCTION_CHECKOUT_ENABLED','DATAFAST_ACTIVATION_ENABLED',
       'DATAFAST_RECURRING_APPROVED','DATAFAST_RECURRING_ENABLED','TABOOLA_S2S_ENABLED'].some(k=>process.env[k]!=='false')) {
    throw new ServiceUnavailableException('E2E blocked: sandbox-only flags, run ID and isolated database required');
  }
  const database=(await db.query('SELECT current_database() AS name')).rows[0]?.name;
  if(database!==name) throw new ServiceUnavailableException('E2E blocked: wrong database');
  const match=(await db.query(existingTestOnly
    ? 'SELECT run_id FROM datafast_e2e_environment WHERE run_id=$1 AND database_name=$2 AND existing_test_database=true'
    : 'SELECT run_id FROM datafast_e2e_environment WHERE run_id=$1 AND database_name=$2',[run,name])).rows[0];
  if(!match) throw new ServiceUnavailableException('E2E blocked: isolated run marker not provisioned');
  return run;
}

export async function requireE2eAccount(c:PoolClient,run:string,userId:string,teamId:string) {
  const row=(await c.query(`SELECT a.pass_kind,u.role,u.email_verified_at,u.email,u.is_active,u.payment_confirmed_at,
      a.test_identity_email,a.test_identity_confirmed_at,t.id AS team_id,
      EXISTS(SELECT 1 FROM internal_user_access ia WHERE ia.user_id=u.id AND ia.status='active' AND ia.internal_role IN ('admin','super_admin')) AS internal_admin,
      EXISTS(SELECT 1 FROM internal_user_access ia WHERE ia.user_id=u.id AND ia.status='active') AS internal_access
      FROM datafast_e2e_accounts a JOIN users u ON u.id=a.user_id
      JOIN teams t ON t.id=a.team_id AND t.owner_id=u.id
      WHERE a.run_id=$1 AND a.user_id=$2 AND a.team_id=$3 AND u.team_id=t.id AND u.deleted_at IS NULL FOR UPDATE OF t,u,a`,[run,userId,teamId])).rows[0];
  if(!row) throw new ForbiddenException('E2E blocked: test account/team not enrolled or ownership changed');
  if(row.pass_kind==='admin' ? !row.internal_admin : row.internal_access || !['user','owner','agent','wholesaler','investor'].includes(row.role))
    throw new ForbiddenException('E2E blocked: incorrect admin or standard customer permissions');
  // A normal new Cortexa customer cannot verify email before paying. Only an
  // explicitly attested, currently allowlisted fixture in the guarded test run
  // may use this path. This does not grant real email verification or modify it.
  const hasAttestation=!!row.test_identity_confirmed_at && !!row.test_identity_email;
  if(hasAttestation && row.test_identity_email !== String(row.email||'').trim().toLowerCase())
    throw new ForbiddenException('E2E blocked: test identity email changed');
  if(!row.email_verified_at) {
    if(!hasAttestation || !row.is_active || row.payment_confirmed_at ||
      !(process.env.DATAFAST_PHASE1_TEST_USER_IDS||'').split(',').map(v=>v.trim()).includes(userId))
      throw new ConflictException('E2E blocked: confirm sandbox test identity first');
  }
  return {...row, emailVerificationMode: row.email_verified_at ? 'verified_email' as const : 'operator_confirmed_sandbox_identity' as const};
}

export async function requireFreshE2eAccount(c:PoolClient,userId:string,teamId:string) {
  const r=(await c.query(`SELECT (
    EXISTS(SELECT 1 FROM subscriptions WHERE team_id=$2 AND status IN ('active','trialing','past_due','unpaid','incomplete')) OR
    EXISTS(SELECT 1 FROM cortexa_ec_bank_transfers WHERE user_id=$1 AND offer_type IN ('regular','trial') AND status IN ('verified','pending_review','awaiting_transfer')) OR
    EXISTS(SELECT 1 FROM nuvei_transactions WHERE user_id=$1 AND amount>0 AND status IN ('success','refunded','partially_refunded')) OR
    EXISTS(SELECT 1 FROM payments p JOIN subscriptions s ON s.id=p.subscription_id JOIN teams t ON t.id=s.team_id WHERE t.owner_id=$1 AND p.amount>0 AND p.status IN ('succeeded','refunded')) OR
    EXISTS(SELECT 1 FROM taboola_conversion_events WHERE customer_id=$1)
  ) AS occupied`,[userId,teamId])).rows[0];
  if(!r||r.occupied) throw new ConflictException('E2E blocked: test account requires no prior payment or active subscription');
}

// Existing CRM plans seeded by migration 159 use category "core"; Admin
// accepts "ai_crm" as a legacy Agentic CRM category. Only the exact requested
// base tier and CRM-enabled legacy row are accepted; no catalog mutation.
// Modern agentic_crm rows retain the explicit operator-selected UUID contract.
const legacyCrmNames:Record<string,string[]> = {
  solo:['solo','solo plan'],
  business:['business','business plan','business (3 users)'],
  scale:['scale','scale plan','scale (5 users)']
};
export async function findDatafastE2ePlan(c:Queryable,id:string,plan:string) {
  const aliases=legacyCrmNames[plan];
  if(!aliases||!UUID.test(id||'')) return null;
  const q=(await c.query(`SELECT id,seat_limit FROM subscription_plans
    WHERE id=$1 AND is_active=true AND deleted_at IS NULL AND plan_kind='base'
      AND (plan_category='agentic_crm' OR
        (LOWER(TRIM(plan_category)) IN ('core','ai_crm')
         AND crm_access IS TRUE AND LOWER(TRIM(name))=ANY($2::text[])))`,[id,aliases])).rows[0];
  return q||null;
}

/** Freeze the plan/team at checkout, never from a callback or the browser. */
export async function quoteE2e(c:PoolClient,userId:string,teamId:string,plan:string) {
  const run=await requireE2eRun(c);
  await requireE2eAccount(c,run,userId,teamId);
  await requireFreshE2eAccount(c,userId,teamId);
  const id=process.env[`DATAFAST_E2E_PLAN_${plan.toUpperCase()}_ID`];
  if(!UUID.test(id||'')) throw new ServiceUnavailableException('E2E blocked: test plan mapping not configured');
  const q=await findDatafastE2ePlan(c,id,plan);
  if(!q||!Number.isSafeInteger(Number(q.seat_limit))||Number(q.seat_limit)<=0) throw new ServiceUnavailableException('E2E blocked: test plan unavailable');
  return {run,teamId,planId:q.id,seats:Number(q.seat_limit)};
}
