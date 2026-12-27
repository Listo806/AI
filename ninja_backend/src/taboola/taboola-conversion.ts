export const TABOOLA_ACCOUNT_ID = 2159285;
export const TABOOLA_EVENT = 'first_paid_subscription';
const supportedCurrencies = new Set('AUD BRL CAD CNY EUR GBP HKD ILS INR JPY KRW MXN NZD RUB SGD THB TRY USD ZAR'.split(' '));

export function validTaboolaClick(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9_.~:+\/-]{1,512}$/.test(value)
    && !/^TEST_/i.test(value) && value !== 'click_id' ? value : null;
}
export function normalizePayment(transaction: unknown, revenue: unknown, currency: unknown) {
  const orderid = typeof transaction === 'string' ? transaction.trim() : '';
  const amount = typeof revenue === 'number' || typeof revenue === 'string' ? String(revenue).trim() : '';
  const code = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  // Don't round, default to USD, or silently change unsupported currency values.
  if (!orderid || orderid.length > 255 || /[\x00-\x1f\x7f]/.test(orderid)) return null;
  if (!/^\d{1,14}(?:\.\d{1,4})?$/.test(amount) || !Number.isFinite(Number(amount)) || Number(amount) <= 0) return null;
  if (!supportedCurrencies.has(code)) return null;
  return {orderid, revenue: amount, currency:code};
}
export function postbackUrl(event: {click_id?:unknown; transaction_id?:unknown; revenue?:unknown; currency?:unknown; account_id?:unknown; event_name?:unknown}): URL | null {
  const click = validTaboolaClick(event.click_id);
  const value = normalizePayment(event.transaction_id,event.revenue,event.currency);
  if (!click || !value || Number(event.account_id)!==TABOOLA_ACCOUNT_ID || event.event_name!==TABOOLA_EVENT) return null;
  // Taboola's S2S API resolves the account through click-id, not a separate id query parameter.
  const url = new URL('https://trc.taboola.com/actions-handler/log/3/s2s-action');
  for(const [k,v] of Object.entries({'click-id':click,name:TABOOLA_EVENT,...value})) url.searchParams.set(k,v);
  return url;
}

export function responseStatus(status: number): 'sent'|'failed'|'unknown' {
  // Taboola documents 204 success and 400 rejection. Other responses are
  // ambiguous: never resend automatically because remote dedup has a short window.
  return status===204?'sent':status===400?'failed':'unknown';
}

export function allowedTestCustomer(value: unknown): string | null | undefined {
  if(value===undefined || value===null || value==='') return null;
  return typeof value==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : undefined;
}

// Paddle's completed transaction grand_total is the amount due after credits;
// the zero balance confirms collection. Paddle values are in minor units.
export function paddleBasePriceIds(env:Record<string,string|undefined>=process.env):Set<string> {
  const keys=['PADDLE_PRICE_SOLO','PADDLE_PRICE_TEAM','PADDLE_PRICE_GROWTH','PADDLE_PRICE_SOLO_ANNUAL','PADDLE_PRICE_TEAM_ANNUAL','PADDLE_PRICE_GROWTH_ANNUAL','PADDLE_PRICE_SOLO_PAIDTRIAL','PADDLE_PRICE_TEAM_PAIDTRIAL','PADDLE_PRICE_GROWTH_PAIDTRIAL','PADDLE_PRICE_BUSINESS_PROMO257'];
  return new Set([...keys.map(k=>env[k]),env.PADDLE_PRICE_BUSINESS_PROMO257||'pri_01m0v8vg783g3f1xfvdkeqb15w',...(env.TABOOLA_PADDLE_BASE_PRICE_IDS||'').split(',')].map(x=>String(x||'').trim()).filter(x=>/^pri_[a-zA-Z0-9]+$/.test(x)));
}
export function paddleSubscriptionPayment(data:any,baseIds=paddleBasePriceIds()) {
  if(data?.status!=='completed'|| !['web','api','subscription_recurring'].includes(data?.origin)
    || typeof data?.subscription_id!=='string'||!data?.billing_period?.starts_at||!data?.billing_period?.ends_at
    || !Array.isArray(data?.items)||!data.items.some((i:any)=>i?.price?.billing_cycle && baseIds.has(i?.price?.id||i?.price_id))) return null;
  const totals=data?.details?.totals;
  if(typeof totals?.grand_total!=='string'||!/^\d{1,14}$/.test(totals.grand_total)||!/^0+$/.test(String(totals.balance??'')))return null;
  const currency=String(data.currency_code||'').toUpperCase();
  const units=Number(totals.grand_total);
  // For the Taboola-supported ISO currencies, JPY and KRW use zero decimals.
  const revenue=['JPY','KRW'].includes(currency)?String(units):(units/100).toFixed(2);
  return normalizePayment(data.id,revenue,currency);
}

// PayPal subscription setup includes a one-time fee, so a SALE.COMPLETED alone
// is insufficient. Match the signed sale to the provider's first REGULAR cycle
// and its latest paid amount/time. Ambiguous or later cycles do not qualify.
export function paypalFirstRegularPayment(resource:any,subscription:any) {
  if(String(resource?.state||'').toLowerCase()!=='completed'||!resource?.billing_agreement_id
    ||subscription?.id!==resource.billing_agreement_id)return null;
  const billing=subscription?.billing_info;
  const regular=Array.isArray(billing?.cycle_executions)?billing.cycle_executions.find((x:any)=>x?.tenure_type==='REGULAR'):null;
  if(Number(regular?.cycles_completed)!==1)return null;
  const payment=normalizePayment(resource.id,resource?.amount?.total,resource?.amount?.currency);
  const latest=billing?.last_payment;
  if(!payment || latest?.amount?.currency_code!==payment.currency || Number(latest?.amount?.value)!==Number(payment.revenue))return null;
  const saleTime=Date.parse(resource.create_time||''),paidTime=Date.parse(latest?.time||'');
  if(!Number.isFinite(saleTime)||!Number.isFinite(paidTime)||Math.abs(saleTime-paidTime)>1000)return null;
  return payment;
}
