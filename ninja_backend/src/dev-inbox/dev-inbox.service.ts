import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { DatabaseService } from '../database/database.service';
import { PlatformMailerService } from '../platform-mail/platform-mailer.service';
import { digest, InboxActor } from './dev-inbox.guard';
import type { PoolClient } from 'pg';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validId = (id: string) => { if (!UUID.test(id || '')) throw new NotFoundException(); return id; };
const msgId = (id: string) => { if (!/^[1-9][0-9]{0,18}$/.test(id || '') || BigInt(id)>BigInt('9223372036854775807')) throw new NotFoundException(); return id; };
const clean = (value: unknown, max: number, required = true) => {
  if (typeof value !== 'string' || value.includes('\0') || value.length > max || (required && !value.trim())) throw new BadRequestException('Invalid input');
  return value.trim();
};
const emailOf = (value: unknown) => { const email=clean(value,254).toLowerCase(); if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) throw new BadRequestException('Invalid email address'); return email; };
const passwordOf = (value: unknown, create = false) => {
  if (typeof value !== 'string' || !value.length || Buffer.byteLength(value)>72 || (create && value.length<12)) throw new BadRequestException('Use a password of 12 or more characters (maximum 72 bytes).');
  return value;
};
type Queryer = Pick<PoolClient,'query'> | DatabaseService;
// Admins, including Super Admins, see only threads they own. Developers see only invited threads.
const scope = (alias: string, kindParam: number, idParam: number) => `(($${kindParam}='admin' AND ${alias}.admin_id=$${idParam}::uuid) OR
  ($${kindParam}='dev' AND EXISTS(SELECT 1 FROM dev_inbox_members dm WHERE dm.conversation_id=${alias}.id AND dm.account_id=$${idParam}::uuid)))`;
const actorKey = (a: InboxActor) => `${a.kind}:${a.id}`;

@Injectable()
export class DevInboxService {
  constructor(private db: DatabaseService, private mail: PlatformMailerService) {}
  private admin(a: InboxActor) { if (a.kind !== 'admin') throw new ForbiddenException('Admin only'); }
  private async thread(a: InboxActor, id: string, db: Queryer = this.db) {
    const { rows }=await db.query(`SELECT c.id,c.name FROM dev_inbox_conversations c WHERE c.id=$1 AND ${scope('c',2,3)}`, [validId(id),a.kind,a.id]);
    if (!rows[0]) throw new NotFoundException('Conversation not found');
    return rows[0];
  }
  async list(a: InboxActor) {
    const { rows }=await this.db.query(`SELECT c.id,c.name,c.created_at, CASE WHEN m.body='' THEN 'Attachment' ELSE m.body END AS last_message,m.created_at AS last_at,
      EXISTS(SELECT 1 FROM dev_inbox_messages unread
        WHERE unread.conversation_id=c.id AND unread.id>COALESCE(r.last_message_id,0)
          AND NOT COALESCE(unread.sender_admin_id=$2::uuid OR unread.sender_dev_id=$2::uuid,false)) AS unread
      FROM dev_inbox_conversations c
      LEFT JOIN LATERAL (SELECT id,body,created_at,sender_admin_id,sender_dev_id FROM dev_inbox_messages WHERE conversation_id=c.id ORDER BY id DESC LIMIT 1) m ON true
      LEFT JOIN dev_inbox_read_states r ON r.conversation_id=c.id AND r.actor_key=$3
      WHERE ${scope('c',1,2)} ORDER BY COALESCE(m.created_at,c.created_at) DESC,c.id`, [a.kind,a.id,actorKey(a)]);
    return rows;
  }
  async create(a: InboxActor, name: unknown) {
    this.admin(a);
    return (await this.db.query('INSERT INTO dev_inbox_conversations(admin_id,name) VALUES($1,$2) RETURNING id,name', [a.id,clean(name,150)])).rows[0];
  }
  // A single owner-filtered DELETE prevents a check/delete race. The existing
  // FK cascades remove messages, attachments, members, invitations, read states.
  // Developer accounts and their other conversations are NOT deleted.
  async deleteConversation(a: InboxActor,id: string) {
    this.admin(a);
    const r=await this.db.query('DELETE FROM dev_inbox_conversations WHERE id=$1 AND admin_id=$2 RETURNING id',[validId(id),a.id]);
    if(!r.rowCount) throw new NotFoundException('Conversation not found');
    return {ok:true};
  }
  async messages(a: InboxActor,id: string,before?: string,around?: string) {
    await this.thread(a,id);
    const anchor=around?msgId(around):null;
    if (anchor && !(await this.db.query('SELECT 1 FROM dev_inbox_messages WHERE conversation_id=$1 AND id=$2',[id,anchor])).rowCount) throw new NotFoundException();
    const params=[id,a.kind,a.id,anchor || (before?msgId(before):null)];
    // Search jumps show the anchor and earlier messages. Latest view is paginated.
    const { rows }=await this.db.query(`SELECT m.id,m.sender_name,m.sender_admin_id IS NOT NULL AS is_admin,m.body,m.pinned,m.created_at,
      (CASE WHEN m.sender_admin_id=$3::uuid OR m.sender_dev_id=$3::uuid THEN true ELSE false END) AS mine,
      COALESCE((SELECT json_agg(json_build_object('id',f.id,'name',f.name,'mime',f.mime,'size',f.size) ORDER BY f.id) FROM dev_inbox_attachments f WHERE f.message_id=m.id),'[]'::json) AS attachments
      FROM dev_inbox_messages m JOIN dev_inbox_conversations c ON c.id=m.conversation_id
      WHERE c.id=$1 AND ${scope('c',2,3)} AND ($4::bigint IS NULL OR m.id ${anchor?'<=':'<'} $4::bigint)
      ORDER BY m.id DESC LIMIT 101`,params);
    const more=rows.length>100;
    return { messages: rows.slice(0,100).reverse(), more, historical: !!anchor };
  }
  async read(a: InboxActor,id: string,last: string) {
    await this.thread(a,id);
    await this.db.query(`INSERT INTO dev_inbox_read_states(conversation_id,actor_key,last_message_id)
      SELECT c.id,$4,m.id FROM dev_inbox_conversations c JOIN dev_inbox_messages m ON m.conversation_id=c.id
      WHERE c.id=$1 AND ${scope('c',2,3)} AND m.id=$5
      ON CONFLICT(conversation_id,actor_key) DO UPDATE SET last_message_id=GREATEST(dev_inbox_read_states.last_message_id,EXCLUDED.last_message_id)`,[id,a.kind,a.id,actorKey(a),msgId(last)]);
    return {ok:true};
  }
  async post(a: InboxActor,id: string,body: unknown,files: Express.Multer.File[]) {
    const content=clean(body ?? '',30000,false);
    if (!content && !files.length) throw new BadRequestException('Write a message or attach a file');
    if(files.length>3 || files.some(f=>!f.buffer || f.size<1 || f.size>8388608)) throw new BadRequestException('Maximum 3 files, 8 MB each');
    return this.db.transaction(async client=>{
      await this.thread(a,id,client);
      const {rows}=await client.query(`INSERT INTO dev_inbox_messages(conversation_id,sender_admin_id,sender_dev_id,sender_name,body)
        SELECT c.id,$4,$5,$6,$7 FROM dev_inbox_conversations c WHERE c.id=$1 AND ${scope('c',2,3)} RETURNING id`,
        [id,a.kind,a.id,a.kind==='admin'?a.id:null,a.kind==='dev'?a.id:null,a.name,content]);
      if(!rows[0]) throw new NotFoundException();
      for(const f of files) await client.query('INSERT INTO dev_inbox_attachments(message_id,name,mime,size,content) VALUES($1,$2,$3,$4,$5)',
        [rows[0].id, f.originalname.replace(/[\x00-\x1f\x7f/\\]/g,'_').slice(0,255)||'attachment', f.mimetype.slice(0,120),f.size,f.buffer]);
      return rows[0];
    });
  }
  async file(a: InboxActor,id: string) {
    const {rows}=await this.db.query(`SELECT f.name,f.content FROM dev_inbox_attachments f
      JOIN dev_inbox_messages m ON m.id=f.message_id JOIN dev_inbox_conversations c ON c.id=m.conversation_id
      WHERE f.id=$1 AND ${scope('c',2,3)}`,[validId(id),a.kind,a.id]);
    if(!rows[0]) throw new NotFoundException();
    return rows[0];
  }
  async pin(a: InboxActor,id: string,message: string,pinned: unknown) {
    this.admin(a); await this.thread(a,id);
    if(typeof pinned!=='boolean') throw new BadRequestException();
    const r=await this.db.query('UPDATE dev_inbox_messages SET pinned=$3 WHERE conversation_id=$1 AND id=$2 RETURNING id',[id,msgId(message),pinned]);
    if(!r.rowCount) throw new NotFoundException();
    return {ok:true};
  }
  async search(a: InboxActor,q: unknown,filter: string) {
    const query=clean(q??'',200,false);
    if(!query) return [];
    if(!['all','messages','files','pinned'].includes(filter)) throw new BadRequestException('Invalid filter');
    const {rows}=await this.db.query(`WITH accessible AS (SELECT c.id,c.name FROM dev_inbox_conversations c WHERE ${scope('c',1,2)}),
      results AS (
        SELECT c.id AS conversation_id,c.name AS conversation_name,m.id AS message_id,
          'messages' AS kind,left(m.body,200) AS title,m.sender_name AS subtitle,m.created_at
        FROM accessible c JOIN dev_inbox_messages m ON m.conversation_id=c.id
        WHERE $4 IN ('all','messages') AND position(lower($3) in lower(m.body))>0
        UNION ALL
        SELECT c.id,c.name,m.id,'files',f.name,left(m.body,240),m.created_at
        FROM accessible c JOIN dev_inbox_messages m ON m.conversation_id=c.id JOIN dev_inbox_attachments f ON f.message_id=m.id
        WHERE $4 IN ('all','files') AND position(lower($3) in lower(f.name))>0
        UNION ALL
        SELECT c.id,c.name,m.id,'pinned',left(m.body,200),'Pinned update',m.created_at
        FROM accessible c JOIN dev_inbox_messages m ON m.conversation_id=c.id
        WHERE $4 IN ('all','pinned') AND m.pinned AND position(lower($3) in lower(m.body))>0
      ) SELECT * FROM results ORDER BY created_at DESC LIMIT 100`,[a.kind,a.id,query,filter]);
    return rows;
  }
  // Notes always use the verified actor's own user ID, never a body/query owner ID.
  async notes(a: InboxActor) {
    this.admin(a);
    return (await this.db.query('SELECT id,title,updated_at FROM dev_inbox_notes WHERE admin_id=$1 ORDER BY updated_at DESC',[a.id])).rows;
  }
  async note(a: InboxActor,id: string) {
    this.admin(a);
    const {rows}=await this.db.query('SELECT id,title,body,updated_at FROM dev_inbox_notes WHERE id=$1 AND admin_id=$2',[validId(id),a.id]);
    if(!rows[0]) throw new NotFoundException(); return rows[0];
  }
  async saveNote(a: InboxActor,title:unknown,body:unknown,id?:string) {
    this.admin(a); const t=clean(title,150); clean(body??'',100000,false); const b=body??'';
    const r=id?await this.db.query('UPDATE dev_inbox_notes SET title=$3,body=$4,updated_at=now() WHERE id=$1 AND admin_id=$2 RETURNING id,title,body,updated_at',[validId(id),a.id,t,b]):
      await this.db.query('INSERT INTO dev_inbox_notes(admin_id,title,body) VALUES($1,$2,$3) RETURNING id,title,body,updated_at',[a.id,t,b]);
    if(!r.rows[0]) throw new NotFoundException(); return r.rows[0];
  }
  async deleteNote(a: InboxActor,id: string) {
    this.admin(a);
    const r=await this.db.query('DELETE FROM dev_inbox_notes WHERE id=$1 AND admin_id=$2 RETURNING id',[validId(id),a.id]);
    if(!r.rowCount) throw new NotFoundException('Note not found');
    return {ok:true};
  }
  async throttle(key: string,max: number) {
    const {rows}=await this.db.query(`INSERT INTO dev_inbox_attempts(bucket,hits,expires_at) VALUES($1,1,now()+interval '15 minutes')
      ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN dev_inbox_attempts.expires_at<=now() THEN 1 ELSE dev_inbox_attempts.hits+1 END,
        expires_at=CASE WHEN dev_inbox_attempts.expires_at<=now() THEN now()+interval '15 minutes' ELSE dev_inbox_attempts.expires_at END
      RETURNING hits`,[digest(key)]);
    if(rows[0].hits>max) throw new HttpException('Too many attempts. Try again later.',429);
  }
  async invite(a: InboxActor,id:string,rawEmail:unknown) {
    this.admin(a); const email=emailOf(rawEmail); const c=await this.thread(a,id);
    await this.throttle('invite:'+a.id,20);
    const token=randomBytes(32).toString('hex'), hash=digest(token);
    await this.db.query(`INSERT INTO dev_inbox_invitations(token_hash,conversation_id,email,expires_at) VALUES($1,$2,$3,now()+interval '48 hours')`,[hash,id,email]);
    // Match the canonical site origin; avoid a host redirect on invitation links.
    const url='https://www.cortexaaicrm.com/dev-inbox#invite='+token;
    const delivered=await this.mail.sendDevInboxInvitation(email,c.name,url).catch(()=>false);
    if(!delivered) {
      await this.db.query('DELETE FROM dev_inbox_invitations WHERE token_hash=$1 AND used_at IS NULL',[hash]);
      throw new ServiceUnavailableException('Invitation email could not be sent. Check email provider configuration.');
    }
    return {ok:true};
  }
  private async session(db:Queryer,accountId:string) {
    const token='di_'+randomBytes(32).toString('hex');
    await db.query(`INSERT INTO dev_inbox_sessions(token_hash,account_id,expires_at) VALUES($1,$2,now()+interval '12 hours')`,[digest(token),accountId]);
    return token;
  }
  async login(rawEmail:unknown,rawPassword:unknown,ip:string) {
    const email=emailOf(rawEmail),password=passwordOf(rawPassword);
    await this.throttle('login-ip:'+ip,35); await this.throttle('login-email:'+email,10);
    const {rows}=await this.db.query('SELECT id,password_hash,active FROM dev_inbox_accounts WHERE email=$1',[email]);
    const row=rows[0];
    // Constant-cost bcrypt comparison even if account doesn't exist.
    const ok=await bcrypt.compare(password,row?.password_hash||'$2b$12$C6UzMDM.H6dfI/f/IKcEe.aj0hC9lWEO83yRpws0WCx/JkBRpfg7y');
    if(!row?.active||!ok) throw new UnauthorizedException('Invalid email or password');
    return {token:await this.session(this.db,row.id)};
  }
  async accept(rawToken:unknown,rawEmail:unknown,rawPassword:unknown,ip:string) {
    const token=clean(rawToken,64),email=emailOf(rawEmail),password=passwordOf(rawPassword);
    if(!/^[a-f0-9]{64}$/.test(token)) throw new BadRequestException('Invalid or expired invitation');
    await this.throttle('accept-ip:'+ip,30); await this.throttle('accept-token:'+token,8);
    return this.db.transaction(async client=>{
      const {rows}=await client.query(`SELECT conversation_id,email FROM dev_inbox_invitations WHERE token_hash=$1 AND email=$2 AND used_at IS NULL AND expires_at>now() FOR UPDATE`,[digest(token),email]);
      const inv=rows[0]; if(!inv) throw new BadRequestException('Invalid or expired invitation');
      // Different invites for the same email serialize account creation and password checks.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['dev-inbox:'+email]);
      let account=(await client.query('SELECT id,password_hash,active FROM dev_inbox_accounts WHERE email=$1',[email])).rows[0];
      if(account) {
        if(!account.active || !await bcrypt.compare(password,account.password_hash)) throw new UnauthorizedException('Use your existing Dev Inbox password');
      } else {
        passwordOf(password,true);
        account=(await client.query('INSERT INTO dev_inbox_accounts(email,password_hash) VALUES($1,$2) RETURNING id',[email,await bcrypt.hash(password,12)])).rows[0];
      }
      await client.query('INSERT INTO dev_inbox_members(conversation_id,account_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[inv.conversation_id,account.id]);
      await client.query('UPDATE dev_inbox_invitations SET used_at=now() WHERE token_hash=$1',[digest(token)]);
      return {token:await this.session(client,account.id),conversation_id:inv.conversation_id};
    });
  }
  async logout(a:InboxActor,authorization:string) {
    if(a.kind==='dev') await this.db.query('DELETE FROM dev_inbox_sessions WHERE token_hash=$1 AND account_id=$2',[digest(authorization.replace(/^Bearer /i,'')),a.id]);
    return {ok:true};
  }
}
