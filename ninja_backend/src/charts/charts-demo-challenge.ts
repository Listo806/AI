import { Decimal } from './charts-demo-decimal';
import { CHALLENGE_PLANS, trailingThreshold, evaluationStatus } from './charts-demo-rules';
export type Plan = keyof typeof CHALLENGE_PLANS;
export function challengeRules(plan: Plan) {
 if (!Object.prototype.hasOwnProperty.call(CHALLENGE_PLANS,plan)) throw new Error('Unknown challenge plan');
 const p = CHALLENGE_PLANS[plan];
 if (!p) throw new Error('Unknown challenge plan');
 return { ...p, plan, leverage: 100, consistencyPercent: 40, timezone: 'America/New_York', initialThreshold: p.starting-p.allowance };
}
const fmt = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'short',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
/** Base session only: approved instrument calendar must also permit execution. */
export function challengeSession(now: number) {
 if (!Number.isFinite(now)) throw new Error('Invalid time');
 const parts = Object.fromEntries(fmt.formatToParts(new Date(now)).map(p=>[p.type,p.value]));
 const minute = Number(parts.hour)*60+Number(parts.minute);
 const evening = minute>=1080;
 const morning = minute<970;
 const open = (evening && ['Sun','Mon','Tue','Wed','Thu'].includes(parts.weekday)) || (morning && ['Mon','Tue','Wed','Thu','Fri'].includes(parts.weekday));
 const day = new Date(Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day)+(evening?1:0))).toISOString().slice(0,10);
 return {open,tradingDay:day};
}
export type Exposure = {volume: number; standardEquivalentPerLot?: number; approved?: boolean};
/** Missing weights fail closed; gross, never netted by direction. */
export function exposureAllowed(existing: Exposure[], candidate: Exposure, cap: number): boolean {
 if(!Number.isSafeInteger(cap)||cap<=0)return false;
 let gross=Decimal.of(0);
 for(const p of [...existing,candidate]) {
  const w=p.standardEquivalentPerLot;
  if(p.approved!==true || typeof w!=='number'||!Number.isFinite(w)||w<=0||!Number.isFinite(p.volume)||p.volume<=0)return false;
  gross=gross.add(Decimal.of(p.volume).mul(Decimal.of(w)));
 }
 return gross.n <= BigInt(cap)*gross.d;
}
export function finalizeDay(plan: Plan, previousThreshold: number, closingBalance: number, flat: boolean, exception: boolean) {
 if(!flat||exception)throw new Error('Unresolved cutoff');
 const p=challengeRules(plan);
 if(!Number.isSafeInteger(previousThreshold)||!Number.isSafeInteger(closingBalance)||previousThreshold<p.initialThreshold||previousThreshold>p.starting)throw new Error('Invalid minor units or threshold');
 return trailingThreshold(p.starting,p.allowance,previousThreshold,closingBalance);
}
export function challengeStatus(input: {plan:Plan; previousStatus:string; equity:number|null; threshold:number; net:number; bestDay:number; flat:boolean; pendingOrders:number; cutoffException:boolean; verified:boolean}) {
 if(input.previousStatus==='breached'||input.previousStatus==='passed')return input.previousStatus;
 const p=challengeRules(input.plan);
 if(input.equity===null||!Number.isSafeInteger(input.equity))return input.net>=p.target?'target_reached_pending_checks':'in_progress';
 return evaluationStatus({breached:false,equity:input.equity,threshold:input.threshold,net:input.net,target:p.target,bestDay:input.bestDay,flat:input.flat&&input.pendingOrders===0,checksPassed:input.verified&&!input.cutoffException});
}

/** Compare persisted USD amounts without rounding equity to cents. */
export function drawdownBreached(equity: number|string, threshold: number|string): boolean {
 const delta=Decimal.of(equity).sub(Decimal.of(threshold));
 return delta.n<=0n;
}

/** Most recent scheduled weekday cutoff, including weekends and DST. */
export function lastChallengeCutoff(now:number):string {
 const p=Object.fromEntries(fmt.formatToParts(new Date(now)).map(x=>[x.type,x.value]));
 const d=new Date(Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day)));
 if(Number(p.hour)*60+Number(p.minute)<970)d.setUTCDate(d.getUTCDate()-1);
 while(d.getUTCDay()===0||d.getUTCDay()===6)d.setUTCDate(d.getUTCDate()-1);
 return d.toISOString().slice(0,10);
}

/** USD amounts at database precision; rule snapshot is in cents. */
export function eodThreshold(starting:string, allowanceCents:number, previous:string, closing:string):string {
 if(!Number.isSafeInteger(allowanceCents)||allowanceCents<=0)throw new Error('Invalid allowance');
 const start=Decimal.of(starting), old=Decimal.of(previous), allowance=Decimal.of(allowanceCents).div(Decimal.of(100));
 if(old.sub(start).n>0n||old.sub(start.sub(allowance)).n<0n)throw new Error('Invalid threshold');
 const candidate=Decimal.of(closing).sub(allowance);
 const capped=candidate.sub(start).n>0n?start:candidate;
 return (capped.sub(old).n>0n?capped:old).fixed();
}
export function consistencySatisfied(net:string,best:string):boolean|null {
 const n=Decimal.of(net), b=Decimal.of(best);
 if(n.n<=0n)return null;
 return b.mul(Decimal.of(5)).sub(n.mul(Decimal.of(2))).n<=0n;
}

/** Compare realized account profit to the immutable target in minor units. */
export function targetReached(balance:string,starting:string,targetCents:number):boolean {
 if(!Number.isSafeInteger(targetCents)||targetCents<=0)throw new Error('Invalid target');
 return Decimal.of(balance).sub(Decimal.of(starting)).mul(Decimal.of(100)).sub(Decimal.of(targetCents)).n>=0n;
}

/** Preflight for new exposure. Does not authorize execution by itself. */
export function challengeExposurePreflight(input:{status:string;cutoffException:boolean;stopout:boolean;now:number;existing:Exposure[];candidate:Exposure;cap:number}):string|null {
 if(!['in_progress','target_reached_pending_checks'].includes(input.status))return 'challenge_inactive';
 if(input.cutoffException)return 'challenge_cutoff_unresolved';
 if(input.stopout)return 'stopout_active';
 if(!challengeSession(input.now).open||challengeClosingWindow(input.now))return 'challenge_session_closed';
 if(!exposureAllowed(input.existing,input.candidate,input.cap))return 'challenge_exposure_unapproved_or_exceeded';
 return null;
}
/** Passing requires independent verification, not just recorded EOD profit. */
export function verifiedPassing(input:{balance:string;starting:string;targetCents:number;equity:string;threshold:string;recordedNet:string;bestDay:string;openPositions:number;pendingOrders:number;cutoffException:boolean;historyVerified:boolean;rulesVerified:boolean}):boolean {
 return input.historyVerified===true && input.rulesVerified===true && input.cutoffException===false && input.openPositions===0 && input.pendingOrders===0 && !drawdownBreached(input.equity,input.threshold) && targetReached(input.balance,input.starting,input.targetCents) && Decimal.of(input.balance).sub(Decimal.of(input.starting)).sub(Decimal.of(input.recordedNet)).n===0n && consistencySatisfied(input.recordedNet,input.bestDay)===true;
}

/** Accounting reconciliation alone is not proof of complete session coverage. */
export function challengeHistoryReconciled(balance:string,starting:string,recordedNet:string):boolean {
 return Decimal.of(balance).sub(Decimal.of(starting)).sub(Decimal.of(recordedNet)).n===0n;
}

/** Diagnostic only: weekday coverage is not proof of approved exchange calendars or historical equity. */
export function challengeVerificationBlockers(x:{missingDays:number;reconciled:boolean;cutoffException:boolean;positions:number;pending:number;consistency:boolean|null;verified:boolean}):string[]{
 const reasons:string[]=[];
 if(x.missingDays>0)reasons.push('missing_eod_days');
 if(!x.reconciled)reasons.push('ledger_not_reconciled');
 if(x.cutoffException)reasons.push('cutoff_unresolved');
 if(x.positions>0)reasons.push('open_positions');
 if(x.pending>0)reasons.push('pending_orders');
 if(x.consistency!==true)reasons.push('consistency_not_satisfied');
 if(!x.verified)reasons.push('independent_verification_required');
 return reasons;
}

/** Operational close window: reserve ten seconds before the hard cutoff. */
export function challengeClosingWindow(now:number):boolean {
 const session=challengeSession(now);
 if(!session.open)return false;
 const p=Object.fromEntries(fmt.formatToParts(new Date(now+10000)).map(x=>[x.type,x.value]));
 return Number(p.hour)*60+Number(p.minute)===970;
}

/** Late exposure requires review, never a synthetic fill or automatic breach. */
export function cutoffNeedsReview(x:{closing:boolean;cutoffElapsed:boolean;openPositions:number;canceledOrders:number}):boolean {
 return (!x.closing||x.cutoffElapsed)&&(x.openPositions>0||x.canceledOrders>0);
}

/** Verify the immutable plan snapshot before evaluating any passing candidate. */
export function challengePlanVerified(r:any, starting:string, leverage:number):boolean {
 try {
  if(!r || !Object.prototype.hasOwnProperty.call(CHALLENGE_PLANS,r.plan))return false;
  const p=challengeRules(r.plan as Plan);
  return r.version===1&&r.moneyUnit==='USD-cent'&&leverage===100&&Object.entries(p).every(([k,v])=>r[k]===v)&&Decimal.of(starting).mul(Decimal.of(100)).sub(Decimal.of(p.starting)).n===0n;
 }catch{return false;}
}

/** A passing candidate is not a verified pass. Fail closed on incomplete evidence. */
export function challengePassingCandidate(x:Parameters<typeof verifiedPassing>[0]&{status:string;missingDays:number;stopout:boolean}):boolean {
 try{return x.status==='target_reached_pending_checks'&&x.missingDays===0&&x.stopout===false&&verifiedPassing({...x,historyVerified:true});}catch{return false;}
}

/** A completed day must reconcile independently of the aggregate evaluation profit. */
export function challengeDayReconciled(previous: string, closing: string, executionNet: string, ledgerNet: string): boolean {
 try { return Decimal.of(closing).sub(Decimal.of(previous)).sub(Decimal.of(executionNet)).n===0n && Decimal.of(executionNet).sub(Decimal.of(ledgerNet)).n===0n; } catch { return false; }
}

/** Resolve only a disproven cutoff flag; actual late exposure requires an approved recovery policy. */
export function canResolveCutoffFlag(x:{flaggedDay:unknown;lastCompletedDay:string;historicalViolation:unknown;open:unknown;pending:unknown}):boolean {
 return typeof x.flaggedDay==='string' && /^\d{4}-\d{2}-\d{2}$/.test(x.flaggedDay) && x.flaggedDay<=x.lastCompletedDay && x.historicalViolation===null && x.open===false && x.pending===false;
}
