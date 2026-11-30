import { challengeRules, Plan } from './charts-demo-challenge';
import { Injectable, BadRequestException, NotFoundException, ConflictException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

@Injectable()
export class ChartsDemoAccountService {
  constructor(private readonly db: DatabaseService) {}
  private timezone(value: unknown): string {
    if (typeof value !== 'string' || value.length > 100) throw new BadRequestException('Invalid timezone');
    try { return new Intl.DateTimeFormat('en-US', {timeZone:value}).resolvedOptions().timeZone; }
    catch { throw new BadRequestException('Invalid timezone'); }
  }
  async create(user: string, body: any) {
    if (body?.accountType === 'challenge') return this.createChallenge(user,body);
    const key = body?.requestKey;
    const balance = body?.startingBalance;
    const timezone = this.timezone(body?.timezone ?? 'UTC');
    if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(key)) throw new BadRequestException('Invalid requestKey');
    if (![3000,5000,10000,25000,50000,100000].includes(balance)) throw new BadRequestException('Invalid starting balance');
    const leverage=body?.leverage??100;
    if (![1,10,20,30,50,100,200,500].includes(leverage)) throw new BadRequestException('Invalid leverage');
    if (body?.accountType && body.accountType !== 'practice') throw new BadRequestException('Challenge enrollment is not enabled');
    if (body?.currency && body.currency !== 'USD') throw new BadRequestException('Only USD is enabled');
    return this.db.transaction(async c => {
      const inserted = (await c.query(`INSERT INTO charts_demo_accounts(user_id,account_type,currency,timezone,starting_balance,balance,creation_key,leverage)
        VALUES($1,'practice','USD',$2,$3,$3,$4,$5) ON CONFLICT(user_id,creation_key) DO NOTHING RETURNING *`,[user,timezone,balance,key,leverage])).rows[0];
      if (inserted) {
        await c.query(`INSERT INTO charts_demo_ledger(account_id,event_key,kind,amount) VALUES($1,'initial-deposit','deposit',$2)`,[inserted.id,balance]);
        return inserted;
      }
      const existing = (await c.query('SELECT * FROM charts_demo_accounts WHERE user_id=$1 AND creation_key=$2',[user,key])).rows[0];
      if (!existing || existing.account_type!=='practice' || Number(existing.starting_balance)!==balance || Number(existing.leverage)!==leverage) throw new ConflictException('Request key already used');
      return existing;
    });
  }
  private async createChallenge(user:string, body:any) {
    if (process.env.CHARTS_DEMO_CHALLENGE_ENROLLMENT_ENABLED !== 'true') throw new BadRequestException('Challenge enrollment disabled');
    const key=body?.requestKey;
    if(typeof key!=='string'||! /^[A-Za-z0-9_-]{16,100}$/.test(key)) throw new BadRequestException('Invalid requestKey');
    if(!['foundation','momentum','apex'].includes(body.plan)) throw new BadRequestException('Invalid challenge plan');
    const rules=challengeRules(body.plan as Plan);
    const balance=rules.starting/100;
    if((body.currency!==undefined&&body.currency!=='USD')||(body.leverage!==undefined&&body.leverage!==100)||(body.startingBalance!==undefined&&body.startingBalance!==balance)) throw new BadRequestException('Challenge rules are fixed');
    return this.db.transaction(async c=>{
      const a=(await c.query(`INSERT INTO charts_demo_accounts(user_id,account_type,currency,timezone,starting_balance,balance,creation_key,leverage,rules,challenge_status,challenge_threshold)
        VALUES($1,'challenge','USD','America/New_York',$2,$2,$3,100,$4::jsonb,'in_progress',$5) ON CONFLICT(user_id,creation_key) DO NOTHING RETURNING *`,[user,balance,key,JSON.stringify({...rules,version:1,moneyUnit:'USD-cent'}),rules.initialThreshold/100])).rows[0];
      if(a){await c.query("INSERT INTO charts_demo_ledger(account_id,event_key,kind,amount) VALUES($1,'initial-deposit','deposit',$2)",[a.id,balance]);return a;}
      const old=(await c.query('SELECT * FROM charts_demo_accounts WHERE user_id=$1 AND creation_key=$2',[user,key])).rows[0];
      if(!old||old.account_type!=='challenge'||old.rules?.plan!==body.plan) throw new ConflictException('Request key already used');
      return old;
    });
  }
  async funding(user:string,id:string,b:any) {
    if(typeof b?.requestKey!=='string'||! /^[A-Za-z0-9_-]{16,100}$/.test(b.requestKey)) throw new BadRequestException('Invalid request key');
    if(!['fund','reset'].includes(b.action)) throw new BadRequestException('Invalid action');
    if(b.action==='fund'&&![3000,5000,10000,25000,50000,100000].includes(b.amount)) throw new BadRequestException('Invalid funding amount');
    if(b.action==='reset'&&b.confirm!==true) throw new BadRequestException('Confirmation required');
    const payload=JSON.stringify(b);
    return this.db.transaction(async c=>{
      const a=(await c.query('SELECT * FROM charts_demo_accounts WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,user])).rows[0];
      if(!a) throw new NotFoundException('Account not found');
      if(a.account_type!=='practice') throw new BadRequestException('Practice accounts only');
      const old=(await c.query('SELECT result,payload=$3::jsonb AS same FROM charts_demo_commands WHERE account_id=$1 AND request_key=$2',[id,b.requestKey,payload])).rows[0];
      if(old){if(!old.same) throw new ConflictException('Request key reused');return old.result;}
      if(b.action==='reset'){
        await c.query("UPDATE charts_demo_orders SET status='canceled' WHERE account_id=$1 AND status='pending'",[id]);
        await c.query('UPDATE charts_demo_positions SET closed_at=now() WHERE account_id=$1 AND closed_at IS NULL',[id]);
        await c.query('INSERT INTO charts_demo_resets(account_id,generation,previous_balance,restored_balance) VALUES($1,$2,$3,$4)',[id,a.generation+1,a.balance,a.starting_balance]);
        await c.query('UPDATE charts_demo_accounts SET generation=generation+1,balance=starting_balance,stopout_active=false WHERE id=$1',[id]);
        await c.query("INSERT INTO charts_demo_ledger(account_id,event_key,kind,amount) VALUES($1,$2,'reset',$3)",[id,b.requestKey+':reset',a.starting_balance]);
      }else{
        await c.query("INSERT INTO charts_demo_ledger(account_id,event_key,kind,amount) VALUES($1,$2,'deposit',$3)",[id,b.requestKey+':fund',b.amount]);
        await c.query('UPDATE charts_demo_accounts SET balance=balance+$2::numeric WHERE id=$1',[id,b.amount]);
      }
      const result=(await c.query('SELECT id,balance,leverage,generation FROM charts_demo_accounts WHERE id=$1',[id])).rows[0];
      await c.query('INSERT INTO charts_demo_commands(account_id,request_key,payload,result) VALUES($1,$2,$3,$4)',[id,b.requestKey,payload,JSON.stringify(result)]);
      return result;
    });
  }
  async list(user:string) {
    return (await this.db.query('SELECT id,account_type,currency,timezone,starting_balance,balance,leverage,created_at,challenge_status,challenge_threshold,rules FROM charts_demo_accounts WHERE user_id=$1 ORDER BY created_at DESC,id',[user])).rows;
  }
  async setTimezone(user:string,id:string,value:unknown) {
    const row=(await this.db.query("UPDATE charts_demo_accounts SET timezone=$3 WHERE id=$1 AND user_id=$2 AND account_type='practice' RETURNING id,timezone",[id,user,this.timezone(value)])).rows[0];
    if(!row) throw new NotFoundException('Demo account not found');
    return row;
  }
  async snapshot(user:string,id:string) {
    return this.db.transaction(async c=>{
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const account=(await c.query('SELECT id,account_type,currency,timezone,starting_balance,balance,leverage,rules,created_at FROM charts_demo_accounts WHERE id=$1 AND user_id=$2',[id,user])).rows[0];
      if(!account) throw new NotFoundException('Demo account not found');
      const positions=(await c.query('SELECT * FROM charts_demo_positions WHERE account_id=$1 AND generation=(SELECT generation FROM charts_demo_accounts WHERE id=$1) AND closed_at IS NULL AND volume>0 ORDER BY opened_at,id',[id])).rows;
      const pendingOrders=(await c.query("SELECT * FROM charts_demo_orders WHERE account_id=$1 AND generation=(SELECT generation FROM charts_demo_accounts WHERE id=$1) AND status='pending' ORDER BY created_at,id",[id])).rows;
      return {account,positions,pendingOrders,executionEnabled:false,equity:null,margin:null,freeMargin:null,marginLevel:null,unrealizedProfit:null};
    });
  }
  private async historyReport(user:string,id:string) {
    return this.db.transaction(async c=>{
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const account=(await c.query('SELECT id,account_type,currency,timezone,balance,generation FROM charts_demo_accounts WHERE id=$1 AND user_id=$2',[id,user])).rows[0];
      if(!account) throw new NotFoundException('Demo account not found');
      const args=[id,account.generation];
      const read=async(sql:string)=>{
        const rows=(await c.query(sql,args)).rows;
        if(rows.length>10000) throw new BadRequestException('History exceeds report limit; use paginated history API');
        return rows;
      };
      const positions=await read(`SELECT id,order_id,symbol,side,entry_price,sl,tp,opened_at,closed_at FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NOT NULL ORDER BY closed_at,id LIMIT 10001`);
      const orders=await read(`SELECT id,symbol,side,kind,volume,requested_price,status,created_at FROM charts_demo_orders WHERE account_id=$1 AND generation=$2 ORDER BY created_at,id LIMIT 10001`);
      const deals=await read(`SELECT e.id,e.order_id,e.position_id,e.direction,e.volume,e.price,e.realized,e.commission,e.swap,e.executed_at,e.assigned_session_date,o.symbol,o.side FROM charts_demo_executions e JOIN charts_demo_orders o ON o.account_id=e.account_id AND o.id=e.order_id WHERE e.account_id=$1 AND e.generation=$2 ORDER BY e.executed_at,e.id LIMIT 10001`);
      const ledger=await read(`SELECT id,kind,amount,occurred_at,assigned_session_date FROM charts_demo_ledger WHERE account_id=$1 AND generation=$2 ORDER BY occurred_at,id LIMIT 10001`);
      return {account,positions,orders,deals,ledger};
    });
  }
  async history(user:string,id:string,query:any) {
    const kind=query?.kind ?? 'deals';
    if(kind==='report') return this.historyReport(user,id);
    const sources:Record<string,[string,string]>={positions:['charts_demo_positions','closed_at'],orders:['charts_demo_orders','created_at'],deals:['charts_demo_executions','executed_at'],ledger:['charts_demo_ledger','occurred_at']};
    if(!Object.prototype.hasOwnProperty.call(sources,kind)) throw new BadRequestException('Invalid history kind');
    const [table,date]=sources[kind];
    const direction=query?.sort ?? 'desc';
    if(direction!=='asc' && direction!=='desc') throw new BadRequestException('Invalid sort');
    const limit=Number(query?.limit ?? 100), offset=Number(query?.offset ?? 0);
    if(!Number.isInteger(limit)||limit<1||limit>500||!Number.isSafeInteger(offset)||offset<0) throw new BadRequestException('Invalid pagination');
    const parse=(v:any)=>{if(v==null)return null;if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v)||!Number.isFinite(Date.parse(v)))throw new BadRequestException('Use ISO timestamp with offset');return new Date(v).toISOString();};
    const from=parse(query?.from),to=parse(query?.to);
    if(from&&to&&from>=to)throw new BadRequestException('Invalid date range');
    const symbol=query?.symbol??null;
    if(symbol!==null&&(typeof symbol!=='string'||symbol.length>64||kind==='ledger'))throw new BadRequestException('Invalid symbol');
    return this.db.transaction(async c=>{
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      if(!(await c.query('SELECT 1 FROM charts_demo_accounts WHERE id=$1 AND user_id=$2',[id,user])).rows.length)throw new NotFoundException('Demo account not found');
      const join=kind==='deals'?'JOIN charts_demo_orders o ON o.account_id=t.account_id AND o.id=t.order_id':'';
      const symbolExpr=kind==='deals'?'o.symbol':kind==='ledger'?'NULL::text':'t.symbol';
      const rows=(await c.query(`SELECT t.*${kind==='deals'?',o.symbol,o.side':''} FROM ${table} t ${join} WHERE t.account_id=$1 AND t.generation=(SELECT generation FROM charts_demo_accounts WHERE id=$1) AND t.${date} IS NOT NULL AND ($2::timestamptz IS NULL OR t.${date}>=$2) AND ($3::timestamptz IS NULL OR t.${date}<$3) AND ($4::text IS NULL OR ${symbolExpr}=$4) ORDER BY t.${date} ${direction},t.id ${direction} LIMIT $5 OFFSET $6`,[id,from,to,symbol,limit+1,offset])).rows;
      return {items:rows.slice(0,limit),hasMore:rows.length>limit,limit,offset};
    });
  }
}
