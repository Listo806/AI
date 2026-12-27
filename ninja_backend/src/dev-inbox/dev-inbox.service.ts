import { resolveOpenAITranscription, logOpenAIModel } from '../config/openai-model-policy';
import { BadRequestException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { randomBytes, randomUUID } from 'crypto';
import * as bcrypt from 'bcryptjs';
import axios from 'axios';
import FormData from 'form-data';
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
// Ongoing access applies ONLY to shared rooms. A direct conversation always
// requires the nominated recipient AND an active explicit membership.
const explicitGrant=(c:string,id:string,when='')=>`EXISTS(SELECT 1 FROM dev_inbox_members dm WHERE dm.conversation_id=${c}.id AND dm.account_id=${id}::uuid${when})`;
const ongoingGrant=(c:string,id:string,when='')=>`EXISTS(SELECT 1 FROM dev_inbox_ongoing_members om WHERE om.admin_id=${c}.admin_id AND om.account_id=${id}::uuid${when})`;
const developerScope=(c:string,id:string,event=false)=>{
  const direct=explicitGrant(c,id,event?' AND dm.granted_at<=e.created_at':'');
  const ongoing=ongoingGrant(c,id,event?' AND om.granted_at<=e.created_at':'');
  return `((${c}.visibility='direct' AND ${c}.direct_recipient_id=${id}::uuid AND ${direct})
    OR (${c}.visibility='shared' AND (${direct} OR ${ongoing})))`;
};
const scope=(c:string,kindParam:number,idParam:number,event=false)=>`(($${kindParam}='admin' AND ${c}.admin_id=$${idParam}::uuid)
  OR ($${kindParam}='dev' AND ${developerScope(c,'$'+idParam,event)}))`;
// A selectable recipient must already hold an accepted, owner-scoped grant.
const eligibleGrant=(d:string,admin:string)=>`(EXISTS(SELECT 1 FROM dev_inbox_ongoing_members om WHERE om.admin_id=${admin}::uuid AND om.account_id=${d}.id)
 OR EXISTS(SELECT 1 FROM dev_inbox_members dm JOIN dev_inbox_conversations c ON c.id=dm.conversation_id
 WHERE c.admin_id=${admin}::uuid AND dm.account_id=${d}.id AND (c.visibility='shared' OR c.direct_recipient_id=${d}.id)))`;
const actorKey = (a: InboxActor) => `${a.kind}:${a.id}`;

@Injectable()
export class DevInboxService {
  private readonly logger=new Logger(DevInboxService.name);
  constructor(private db: DatabaseService, private mail: PlatformMailerService) {}
  private admin(a: InboxActor) { if (a.kind !== 'admin') throw new ForbiddenException('Admin only'); }
  private async thread(a: InboxActor, id: string, db: Queryer = this.db) {
    const { rows }=await db.query(`SELECT c.id,c.name,c.visibility,c.direct_recipient_id FROM dev_inbox_conversations c WHERE c.id=$1 AND ${scope('c',2,3)}`, [validId(id),a.kind,a.id]);
    if (!rows[0]) throw new NotFoundException('Conversation not found');
    return rows[0];
  }
  async list(a: InboxActor) {
    const { rows }=await this.db.query(`SELECT c.id,c.name,c.created_at,c.visibility,c.is_quick,c.admin_id,c.direct_recipient_id AS recipient_id,d.email AS recipient_email,
      CASE WHEN c.visibility='direct' THEN COALESCE(d.active AND EXISTS(
        SELECT 1 FROM dev_inbox_members dm WHERE dm.conversation_id=c.id AND dm.account_id=c.direct_recipient_id),false) ELSE NULL END AS recipient_active,
      CASE WHEN m.body='' THEN 'Attachment' ELSE m.body END AS last_message,m.created_at AS last_at,
      EXISTS(SELECT 1 FROM dev_inbox_messages unread
        WHERE unread.conversation_id=c.id AND unread.id>COALESCE(r.last_message_id,0)
          AND NOT COALESCE(($1='admin' AND unread.sender_admin_id=$2::uuid) OR ($1='dev' AND unread.sender_dev_id=$2::uuid),false)) AS unread
      FROM dev_inbox_conversations c
      LEFT JOIN dev_inbox_accounts d ON d.id=c.direct_recipient_id
      LEFT JOIN LATERAL (SELECT id,body,created_at,sender_admin_id,sender_dev_id FROM dev_inbox_messages WHERE conversation_id=c.id ORDER BY id DESC LIMIT 1) m ON true
      LEFT JOIN dev_inbox_read_states r ON r.conversation_id=c.id AND r.actor_key=$3
      WHERE ${scope('c',1,2)} ORDER BY COALESCE(m.created_at,c.created_at) DESC,c.id`, [a.kind,a.id,actorKey(a)]);
    return rows;
  }
  async eligibleDevelopers(a:InboxActor){
    this.admin(a);
    const {rows}=await this.db.query(`SELECT d.id,d.email FROM dev_inbox_accounts d WHERE d.active AND ${eligibleGrant('d','$1')} ORDER BY d.email`,[a.id]);
    return rows;
  }
  // The reciprocal contact list is derived only from accepted grants, not
  // pending invitations or arbitrary CRM users. Admins cannot see contacts
  // belonging solely to another Admin; developers see only authorized owners.
  private peerQuery(a:InboxActor, profiles:boolean) {
    const fields=profiles?',d.display_name AS name,d.email,d.avatar_url':'';
    if(a.kind==='admin')return `SELECT d.id,'dev' AS kind${fields}
      FROM dev_inbox_accounts d WHERE d.active AND ${eligibleGrant('d','$1')}`;
    return `SELECT u.id,'admin' AS kind${profiles?',u.name,u.email,u.avatar_url':''}
      FROM users u JOIN internal_user_access ia ON ia.user_id=u.id
      JOIN dev_inbox_accounts d ON d.id=$1 AND d.active
      WHERE ia.status='active' AND ia.internal_role IN ('admin','super_admin')
        AND u.is_active IS NOT FALSE AND ${eligibleGrant('d','u.id')}`;
  }
  async contacts(a:InboxActor) {
    const {rows}=await this.db.query(`${this.peerQuery(a,true)} ORDER BY email,id`,[a.id]);
    return rows;
  }
  async presence(a:InboxActor,rawView:unknown,rawState:unknown,authorization:string) {
    if(typeof rawView!=='string'||!UUID.test(rawView)||(rawState!=='open'&&rawState!=='close'))
      throw new BadRequestException('Invalid presence view');
    const hash=a.kind==='dev'?digest(authorization.replace(/^Bearer /i,'')):null;
    const closed=rawState==='close';
    // Lease expires even if the machine loses connectivity. A close tombstone
    // prevents a delayed heartbeat from reopening the same browser view.
    await this.db.query(`DELETE FROM dev_inbox_presence WHERE expires_at < now()-interval '1 minute'`);
    await this.db.query(`INSERT INTO dev_inbox_presence(actor_kind,actor_id,view_id,dev_session_hash,expires_at,closed)
      VALUES($1,$2,$3,$4,now()+interval '25 seconds',$5)
      ON CONFLICT(actor_kind,actor_id,view_id) DO UPDATE SET
        closed=EXCLUDED.closed,expires_at=EXCLUDED.expires_at
      WHERE NOT dev_inbox_presence.closed
        AND dev_inbox_presence.dev_session_hash IS NOT DISTINCT FROM EXCLUDED.dev_session_hash`,
      [a.kind,a.id,rawView,hash,closed]);
    if(closed)return {ok:true};
    const {rows}=await this.db.query(`SELECT peer.id,peer.kind,EXISTS(
      SELECT 1 FROM dev_inbox_presence p WHERE p.actor_kind=peer.kind
        AND p.actor_id=peer.id AND NOT p.closed AND p.expires_at>now()
        AND (p.actor_kind='admin' OR EXISTS(SELECT 1 FROM dev_inbox_sessions s
          WHERE s.token_hash=p.dev_session_hash AND s.account_id=p.actor_id AND s.expires_at>now()))
      ) AS online FROM (${this.peerQuery(a,false)}) peer ORDER BY peer.id`,[a.id]);
    return {peers:rows};
  }
  async create(a: InboxActor, name: unknown, rawRecipient?:unknown, rawVisibility:unknown='direct', quick=false) {
    this.admin(a);const title=clean(name,150);
    if(rawVisibility!=='direct'&&rawVisibility!=='shared')throw new BadRequestException('Invalid conversation type');
    if(rawVisibility==='shared'&&(rawRecipient!=null||quick))throw new BadRequestException('Shared conversations do not have a direct recipient');
    if(quick&&typeof rawRecipient!=='string')throw new BadRequestException('Choose a developer');
    if(rawRecipient!==undefined&&rawRecipient!==null&&typeof rawRecipient!=='string')throw new BadRequestException('Invalid developer');
    return this.db.transaction(async client=>{
      // Old clients omit recipient. Fail closed with multiple candidates,
      // select the sole eligible developer, or create a private empty draft.
      let recipient=rawVisibility==='shared'?null:rawRecipient as string|null|undefined;
      if(recipient===undefined){
        const choices=(await client.query(`SELECT d.id FROM dev_inbox_accounts d WHERE d.active AND ${eligibleGrant('d','$1')} ORDER BY d.id LIMIT 2`,[a.id])).rows;
        if(choices.length>1)throw new BadRequestException('Choose a developer for this conversation.');
        recipient=choices[0]?.id||null;
      }
      let email=null;
      if(recipient!==null){
        validId(recipient);
        const initial=(await client.query('SELECT email FROM dev_inbox_accounts WHERE id=$1 AND active',[recipient])).rows[0];
        if(!initial)throw new BadRequestException('Choose an eligible developer.');
        // Serializes with accept/revoke, then re-check owner scope after lock.
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['dev-inbox:'+initial.email]);
        const d=(await client.query(`SELECT d.id,d.email FROM dev_inbox_accounts d WHERE d.id=$1 AND d.active AND ${eligibleGrant('d','$2')}`,[recipient,a.id])).rows[0];
        if(!d)throw new BadRequestException('Developer access changed. Reopen New conversation and choose an eligible developer.');
        email=d.email;
        if(quick){
          const existing=(await client.query(`SELECT c.id,c.name,c.created_at,c.visibility,c.is_quick,c.direct_recipient_id AS recipient_id,
            EXISTS(SELECT 1 FROM dev_inbox_members dm WHERE dm.conversation_id=c.id AND dm.account_id=$2) AS recipient_active
            FROM dev_inbox_conversations c WHERE c.admin_id=$1 AND c.direct_recipient_id=$2 AND c.is_quick FOR UPDATE`,[a.id,recipient])).rows[0];
          if(existing){
            if(!existing.recipient_active)throw new BadRequestException('Direct access was revoked. Invite the same developer again.');
            return {...existing,recipient_email:email};
          }
        }
      } // Explicit null is a private draft, allowing a new single-thread
        // invitation without giving the new developer ongoing/shared access.
      const {rows}=await client.query(`INSERT INTO dev_inbox_conversations(admin_id,name,visibility,direct_recipient_id,is_quick)
        VALUES($1,$2,$3,$4,$5) RETURNING id,name,created_at,visibility,is_quick,direct_recipient_id AS recipient_id`,[a.id,title,rawVisibility,recipient,quick]);
      const room=rows[0];
      if(recipient)await client.query('INSERT INTO dev_inbox_members(conversation_id,account_id) VALUES($1,$2)',[room.id,recipient]);
      return {...room,recipient_email:email,recipient_active:!!recipient,unread:false,last_message:null,last_at:null};
    });
  }
  async quickConversation(a:InboxActor,recipient:unknown){
    return this.create(a,'Direct message',recipient,'direct',true);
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
      COALESCE(($2='admin' AND m.sender_admin_id=$3::uuid) OR ($2='dev' AND m.sender_dev_id=$3::uuid),false) AS mine,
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
      // Serialize message-ID assignment within a thread so a later read marker
      // cannot skip an earlier concurrently uncommitted message.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['dev-inbox-thread:'+id]);
      const {rows}=await client.query(`INSERT INTO dev_inbox_messages(conversation_id,sender_admin_id,sender_dev_id,sender_name,body)
        SELECT c.id,$4,$5,$6,$7 FROM dev_inbox_conversations c WHERE c.id=$1 AND ${scope('c',2,3)}
        AND (c.visibility='shared' OR EXISTS(SELECT 1 FROM dev_inbox_members dm JOIN dev_inbox_accounts d ON d.id=dm.account_id
          WHERE dm.conversation_id=c.id AND dm.account_id=c.direct_recipient_id AND d.active)) RETURNING id`,
        [id,a.kind,a.id,a.kind==='admin'?a.id:null,a.kind==='dev'?a.id:null,a.name,content]);
      if(!rows[0]) throw new BadRequestException('This conversation has no active recipient. Invite the assigned developer first.');
      for(const f of files) await client.query('INSERT INTO dev_inbox_attachments(message_id,name,mime,size,content) VALUES($1,$2,$3,$4,$5)',
        [rows[0].id, f.originalname.replace(/[\x00-\x1f\x7f/\\]/g,'_').slice(0,255)||'attachment', f.mimetype.slice(0,120),f.size,f.buffer]);
      await this.recordEvent(client,id,String(rows[0].id),'message',a);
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
  // Event IDs are assigned in commit order among Dev Inbox writers. The
  // advisory lock is acquired LAST, so a later committed event cannot skip
  // an earlier uncommitted ID in a receiver's cursor.
  private async recordEvent(db: Queryer, conversation:string, message:string, type:'message'|'delete'|'pin', a:InboxActor, pinned:boolean|null=null){
    await db.query("SELECT pg_advisory_xact_lock(hashtext('dev-inbox-event-order'))");
    await db.query('INSERT INTO dev_inbox_events(conversation_id,message_id,event_type,actor_key,pinned) VALUES($1,$2,$3,$4,$5)',[conversation,message,type,actorKey(a),pinned]);
  }
  async pin(a: InboxActor,id:string,message:string,pinned:unknown) {
    this.admin(a);validId(id);msgId(message);
    if(typeof pinned!=='boolean')throw new BadRequestException('Invalid pinned state');
    return this.db.transaction(async client=>{
      const r=await client.query(`UPDATE dev_inbox_messages m SET pinned=$4 FROM dev_inbox_conversations c
        WHERE m.conversation_id=c.id AND c.id=$1 AND m.id=$2 AND c.admin_id=$3 RETURNING m.id`,[id,message,a.id,pinned]);
      if(!r.rowCount)throw new NotFoundException();
      await this.recordEvent(client,id,message,'pin',a,pinned);
      return {ok:true};
    });
  }
  async deleteMessage(a:InboxActor,id:string,message:string){
    validId(id);msgId(message);
    // Least privilege: either participant may delete only their own messages.
    return this.db.transaction(async client=>{
      const r=await client.query(`DELETE FROM dev_inbox_messages m USING dev_inbox_conversations c
        WHERE m.conversation_id=c.id AND c.id=$1 AND m.id=$2 AND ${scope('c',3,4)}
        AND (($3='admin' AND m.sender_admin_id=$4::uuid) OR ($3='dev' AND m.sender_dev_id=$4::uuid)) RETURNING m.id`,[id,message,a.kind,a.id]);
      if(!r.rowCount)throw new NotFoundException('Message not found or cannot be deleted');
      await this.recordEvent(client,id,message,'delete',a);
      return {ok:true};
    });
  }
  async pinned(a:InboxActor,before?:string){
    const cursor=before?msgId(before):null;
    const {rows}=await this.db.query(`SELECT c.id AS conversation_id,c.name AS conversation_name,m.id AS message_id,
      'pinned' AS kind,c.name AS title,COALESCE(NULLIF(left(m.body,200),''),(SELECT f.name FROM dev_inbox_attachments f WHERE f.message_id=m.id ORDER BY f.id LIMIT 1),'Attachment') AS subtitle,m.created_at
      FROM dev_inbox_messages m JOIN dev_inbox_conversations c ON c.id=m.conversation_id
      WHERE ${scope('c',1,2)} AND m.pinned AND ($3::bigint IS NULL OR m.id<$3::bigint) ORDER BY m.id DESC LIMIT 101`,[a.kind,a.id,cursor]);
    return {items:rows.slice(0,100),more:rows.length>100};
  }
  async activity(a:InboxActor,after?:string){
    // Baseline on mount means old messages are silent. Newly authorized
    // developers never hear backlog created before either active grant.
    const allowed=scope('c',1,2,true);
    if(after===undefined){
      const {rows}=await this.db.query(`SELECT COALESCE(MAX(e.id),0)::text AS cursor FROM dev_inbox_events e JOIN dev_inbox_conversations c ON c.id=e.conversation_id WHERE ${allowed}`,[a.kind,a.id]);
      return {cursor:rows[0].cursor,events:[],more:false};
    }
    const cursor=after==='0'?'0':msgId(after);
    const {rows}=await this.db.query(`SELECT e.id::text,e.conversation_id,e.message_id::text,e.event_type,e.pinned,
      (e.event_type='message' AND e.actor_key<>$4) AS incoming
      FROM dev_inbox_events e JOIN dev_inbox_conversations c ON c.id=e.conversation_id
      WHERE ${allowed} AND e.id>$3::bigint ORDER BY e.id LIMIT 201`,[a.kind,a.id,cursor,actorKey(a)]);
    const events=rows.slice(0,200);
    return {cursor:events.length?events[events.length-1].id:cursor,events,more:rows.length>200};
  }
  // Keep legacy endpoints compatible, but old opt-outs no longer mute inbox audio.
  async preferences(a:InboxActor){return {message_sounds:true};}
  async savePreferences(a:InboxActor,sounds:unknown){
    if(typeof sounds!=='boolean')throw new BadRequestException('Invalid message sounds preference');
    return {message_sounds:true};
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
        SELECT c.id,c.name,m.id,'pinned',COALESCE(NULLIF(left(m.body,200),''),(SELECT f.name FROM dev_inbox_attachments f WHERE f.message_id=m.id ORDER BY f.id LIMIT 1),'Attachment'),'Pinned update',m.created_at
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
  private async noteImages(db:Queryer,id:string) {
    return (await db.query('SELECT id,position,mime,size FROM dev_inbox_note_images WHERE note_id=$1 ORDER BY position,sort_order',[id])).rows;
  }
  async note(a: InboxActor,id: string) {
    this.admin(a);
    // One snapshot, owner-checked, with metadata only.
    const {rows}=await this.db.query(`SELECT n.id,n.title,n.body,n.updated_at,
      COALESCE((SELECT json_agg(json_build_object('id',i.id,'position',i.position,'mime',i.mime,'size',i.size) ORDER BY i.position,i.sort_order)
        FROM dev_inbox_note_images i WHERE i.note_id=n.id),'[]'::json) AS images
      FROM dev_inbox_notes n WHERE n.id=$1 AND n.admin_id=$2`,[validId(id),a.id]);
    if(!rows[0]) throw new NotFoundException(); return rows[0];
  }
  private imageMime(buffer:Buffer) {
    if(buffer.length>=8 && buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
    if(buffer.length>=3 && buffer[0]===255 && buffer[1]===216 && buffer[2]===255)return 'image/jpeg';
    if(['GIF87a','GIF89a'].includes(buffer.subarray(0,6).toString('ascii')))return 'image/gif';
    if(buffer.subarray(0,4).toString('ascii')==='RIFF'&&buffer.subarray(8,12).toString('ascii')==='WEBP')return 'image/webp';
    throw new BadRequestException('Only PNG, JPEG, GIF and WebP images are supported.');
  }
  async saveNote(a: InboxActor,title:unknown,body:unknown,id?:string,manifest?:unknown,files:Express.Multer.File[]=[]) {
    this.admin(a); const t=clean(title,150); clean(body??'',100000,false); const b=(body??'') as string;
    if(files.length>5 || files.some(f=>!f.buffer||f.buffer.length!==f.size||f.size<1||f.size>8388608))throw new BadRequestException('Maximum 5 images, 8 MB each.');
    const mimes=files.map(f=>this.imageMime(f.buffer));
    let entries:any[]|undefined;
    if(manifest!==undefined){
      try{entries=typeof manifest==='string'?JSON.parse(manifest):manifest as any[];}catch{throw new BadRequestException('Invalid image manifest');}
      if(!Array.isArray(entries)||entries.length>5)throw new BadRequestException('Maximum 5 images per note.');
      const seen=new Set<string>(), indexes=new Set<number>();
      for(const e of entries){
        if(!e || !Number.isInteger(e.position)||e.position<0||e.position>b.length||
          (typeof e.id==='string')===Number.isInteger(e.fileIndex))throw new BadRequestException('Invalid image position or reference');
        if(typeof e.id==='string'){
          if(!UUID.test(e.id)||seen.has(e.id))throw new BadRequestException('Invalid image reference');seen.add(e.id);
        }else{
          if(e.fileIndex<0||e.fileIndex>=files.length||indexes.has(e.fileIndex))throw new BadRequestException('Invalid image upload');indexes.add(e.fileIndex);
        }
      }
      if(indexes.size!==files.length)throw new BadRequestException('Unreferenced image upload');
    }else if(files.length)throw new BadRequestException('Image manifest required');
    return this.db.transaction(async client=>{
      let existing:any[]=[];
      if(id){
        const locked=await client.query('SELECT id FROM dev_inbox_notes WHERE id=$1 AND admin_id=$2 FOR UPDATE',[validId(id),a.id]);
        if(!locked.rowCount)throw new NotFoundException();
        existing=await this.noteImages(client,id);
        if(entries===undefined&&existing.length)throw new BadRequestException('Update Dev Inbox before editing a note with images.');
      }
      const retained=new Map(existing.map(i=>[i.id,i]));
      let total=0;
      for(const e of entries||[]){
        if(e.id&&!retained.has(e.id))throw new NotFoundException('Note image not found');
        total+=e.id?retained.get(e.id).size:files[e.fileIndex].size;
      }
      if(total>24*1024*1024)throw new BadRequestException('Maximum 24 MB of images per note.');
      const result=id?await client.query('UPDATE dev_inbox_notes SET title=$3,body=$4,updated_at=now() WHERE id=$1 AND admin_id=$2 RETURNING id,title,body,updated_at',[id,a.id,t,b]):
        await client.query('INSERT INTO dev_inbox_notes(admin_id,title,body) VALUES($1,$2,$3) RETURNING id,title,body,updated_at',[a.id,t,b]);
      const note=result.rows[0];
      if(!note)throw new NotFoundException();
      if(entries!==undefined){
        const keep=entries.filter(e=>e.id).map(e=>e.id);
        await client.query('DELETE FROM dev_inbox_note_images WHERE note_id=$1 AND NOT (id=ANY($2::uuid[]))',[note.id,keep]);
        for(let i=0;i<entries.length;i++){
          const e=entries[i];
          if(e.id)await client.query('UPDATE dev_inbox_note_images SET position=$3,sort_order=$4 WHERE note_id=$1 AND id=$2',[note.id,e.id,e.position,i]);
          else {const f=files[e.fileIndex];await client.query('INSERT INTO dev_inbox_note_images(note_id,position,sort_order,mime,size,content) VALUES($1,$2,$3,$4,$5,$6)',[note.id,e.position,i,mimes[e.fileIndex],f.size,f.buffer]);}
        }
      }
      return {...note,images:await this.noteImages(client,note.id)};
    });
  }
  async noteImage(a:InboxActor,id:string,image:string){
    this.admin(a);
    const {rows}=await this.db.query(`SELECT i.content FROM dev_inbox_note_images i JOIN dev_inbox_notes n ON n.id=i.note_id
      WHERE n.id=$1 AND n.admin_id=$2 AND i.id=$3`,[validId(id),a.id,validId(image)]);
    if(!rows[0])throw new NotFoundException();
    return rows[0];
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
  async invite(a:InboxActor,id:string,rawEmail:unknown) {
    this.admin(a);const c=await this.thread(a,id);
    return this.sendInvitation(a,id,rawEmail,c.name,false);
  }
  async inviteAll(a:InboxActor,rawEmail:unknown){
    this.admin(a);
    return this.sendInvitation(a,null,rawEmail,'All shared Dev Inbox projects',true);
  }
  private async sendInvitation(a:InboxActor,id:string|null,rawEmail:unknown,label:string,all:boolean){
    const email=emailOf(rawEmail);
    await this.throttle('invite:'+a.id,20);
    const token=randomBytes(32).toString('hex'),hash=digest(token);
    await this.db.transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['dev-inbox:'+email]);
      if(!all){
        const room=(await client.query(`SELECT c.id,c.visibility,c.direct_recipient_id,d.email AS recipient_email
          FROM dev_inbox_conversations c LEFT JOIN dev_inbox_accounts d ON d.id=c.direct_recipient_id
          WHERE c.id=$1 AND c.admin_id=$2 FOR UPDATE OF c`,[id,a.id])).rows[0];
        if(!room)throw new NotFoundException('Conversation not found');
        if(room.visibility==='direct'){
          if(room.direct_recipient_id&&room.recipient_email!==email)throw new BadRequestException('This direct conversation is assigned to another developer. Create a new conversation instead.');
          const pending=await client.query(`SELECT 1 FROM dev_inbox_invitations WHERE conversation_id=$1 AND used_at IS NULL AND expires_at>now() AND email<>$2 LIMIT 1`,[id,email]);
          if(pending.rowCount)throw new BadRequestException('Cancel the existing invitation before inviting another developer.');
        }
      }
      await client.query(`INSERT INTO dev_inbox_invitations(token_hash,conversation_id,email,expires_at,admin_id,access_scope)
      VALUES($1,$2,$3,now()+interval '48 hours',$4,$5)`,[hash,id,email,a.id,all?'all':'conversation']);
    });
    const url='https://www.cortexaaicrm.com/dev-inbox#invite='+token;
    const delivered=await this.mail.sendDevInboxInvitation(email,label,url,all).catch(()=>false);
    if(!delivered){
      await this.db.query('DELETE FROM dev_inbox_invitations WHERE token_hash=$1 AND used_at IS NULL',[hash]);
      throw new ServiceUnavailableException('Invitation email could not be sent. Check email provider configuration.');
    }
    return {ok:true};
  }
  async developers(a:InboxActor){
    this.admin(a);
    const {rows}=await this.db.query(`SELECT d.id,d.email,m.granted_at,d.active FROM dev_inbox_ongoing_members m
      JOIN dev_inbox_accounts d ON d.id=m.account_id WHERE m.admin_id=$1 ORDER BY d.email`,[a.id]);
    return rows;
  }
  async access(a:InboxActor){
    this.admin(a);
    const {rows}=await this.db.query(`
      SELECT d.id,d.email,CASE WHEN d.active THEN 'Active' ELSE 'Inactive' END AS status,'ongoing' AS scope,
        NULL::uuid AS conversation_id,'All shared Dev Inbox projects' AS label,m.granted_at AS created_at
      FROM dev_inbox_ongoing_members m JOIN dev_inbox_accounts d ON d.id=m.account_id WHERE m.admin_id=$1
      UNION ALL
      SELECT d.id,d.email,CASE WHEN d.active THEN 'Active' ELSE 'Inactive' END,'conversation',c.id,c.name,m.granted_at
      FROM dev_inbox_members m JOIN dev_inbox_accounts d ON d.id=m.account_id JOIN dev_inbox_conversations c ON c.id=m.conversation_id WHERE c.admin_id=$1
      UNION ALL
      SELECT i.id,i.email,'Pending',CASE WHEN i.access_scope='all' THEN 'ongoing' ELSE 'conversation' END,i.conversation_id,
        CASE WHEN i.access_scope='all' THEN 'All shared Dev Inbox projects' ELSE c.name END,i.created_at
      FROM dev_inbox_invitations i LEFT JOIN dev_inbox_conversations c ON c.id=i.conversation_id
      WHERE i.admin_id=$1 AND i.used_at IS NULL AND i.expires_at>now()
      ORDER BY email,status,scope,label`,[a.id]);
    return rows;
  }
  async cancelInvite(a:InboxActor,id:string){
    this.admin(a);
    const r=await this.db.query('DELETE FROM dev_inbox_invitations WHERE id=$1 AND admin_id=$2 AND used_at IS NULL AND expires_at>now() RETURNING id',[validId(id),a.id]);
    if(!r.rowCount)throw new NotFoundException('Pending invitation not found. Refresh access and try again.');
    return {ok:true};
  }
  async revokeDeveloper(a:InboxActor,id:string){return this.revokeAccess(a,id,'ongoing');}
  async revokeAccess(a:InboxActor,id:string,kind:string,conversation?:string){
    this.admin(a);validId(id);
    if(!['ongoing','conversation','all'].includes(kind))throw new BadRequestException('Invalid access scope');
    if(kind==='conversation')validId(conversation||'');
    return this.db.transaction(async client=>{
      const account=(await client.query('SELECT email FROM dev_inbox_accounts WHERE id=$1',[id])).rows[0];
      if(!account)throw new NotFoundException('Access not found');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['dev-inbox:'+account.email]);
      let count=0;
      if(kind==='ongoing'||kind==='all'){
        const r=await client.query('DELETE FROM dev_inbox_ongoing_members WHERE admin_id=$1 AND account_id=$2 RETURNING account_id',[a.id,id]);
        count+=r.rowCount||0;
      }
      if(kind==='conversation'||kind==='all'){
        const r=await client.query(`DELETE FROM dev_inbox_members m USING dev_inbox_conversations c
          WHERE c.id=m.conversation_id AND c.admin_id=$1 AND m.account_id=$2 AND ($3::uuid IS NULL OR c.id=$3) RETURNING m.account_id`,[a.id,id,kind==='conversation'?conversation:null]);
        count+=r.rowCount||0;
      }
      const r=await client.query(`DELETE FROM dev_inbox_invitations WHERE admin_id=$1 AND email=$2 AND used_at IS NULL
        AND ($3='all' OR ($3='ongoing' AND access_scope='all') OR ($3='conversation' AND access_scope='conversation' AND conversation_id=$4::uuid)) RETURNING id`,[a.id,account.email,kind,kind==='conversation'?conversation:null]);
      if(!count && !r.rowCount)throw new NotFoundException('Access not found');
      return {ok:true};
    });
  }
  private transcriptionConfig(){
    return {key:process.env.DEV_INBOX_TRANSCRIPTION_API_KEY?.trim()||process.env.OPENAI_API_KEY?.trim()||'',
      model:(()=>{try{return resolveOpenAITranscription('dev-inbox-transcription').model;}catch{return '';}})()};
  }
  transcriptionStatus(){const {key,model}=this.transcriptionConfig();return {enabled:!!key,model};}
  async transcribe(a:InboxActor,target:unknown,conversation:unknown,audio:Express.Multer.File|undefined){
    if(target==='notes')this.admin(a);
    else if(target==='chat'&&typeof conversation==='string'&&conversation)await this.thread(a,conversation);
    else if(target==='chat'&&!conversation)this.admin(a); // unsent admin quick draft
    else throw new BadRequestException('Invalid transcription target');
    const requestId=randomUUID();
    const failure=(code:string,status=503)=>new HttpException({message:'Couldn’t transcribe the audio. Please try again.',code,requestId},status);
    const safe=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(v)?v:'unknown';
    if(!audio?.buffer||!audio.size||audio.size>8*1024*1024||audio.buffer.length!==audio.size)throw failure('invalid_audio',400);
    const b=audio.buffer, tag=(start:number,end:number)=>b.subarray(start,end).toString('ascii');
    // Use the actual recorded container, not a guessed browser extension.
    const format=b.subarray(0,4).equals(Buffer.from([26,69,223,163]))?['webm','audio/webm']:
      tag(4,8)==='ftyp'?['mp4','audio/mp4']:tag(0,4)==='OggS'?['ogg','audio/ogg']:
      tag(0,4)==='RIFF'&&tag(8,12)==='WAVE'?['wav','audio/wav']:
      tag(0,3)==='ID3'||(b[0]===255&&(b[1]&224)===224)?['mp3','audio/mpeg']:
      tag(0,4)==='fLaC'?['flac','audio/flac']:null;
    if(!format){this.logger.warn(JSON.stringify({event:'dev_inbox_transcription',requestId,code:'invalid_audio',bytes:b.length}));throw failure('invalid_audio',400);}
    const {key,model}=this.transcriptionConfig();
    if(!key||!/^[a-zA-Z0-9._-]{1,120}$/.test(model)){
      this.logger.warn(JSON.stringify({event:'dev_inbox_transcription',requestId,code:'configuration_missing_or_invalid',model:safe(model)}));throw failure('configuration_missing_or_invalid');
    }
    await this.throttle('transcribe:'+actorKey(a),20);
    const selection=resolveOpenAITranscription('dev-inbox-transcription');
    logOpenAIModel('dev-inbox-transcription',selection);
    const form=new FormData();
    form.append('file',b,{filename:'recording.'+format[0],contentType:format[1],knownLength:b.length});
    form.append('model',model);
    form.append('response_format','json');
    try{
      const result=await axios.post<{text?:string}>('https://api.openai.com/v1/audio/transcriptions',form,{
        headers:{...form.getHeaders(),Authorization:'Bearer '+key,'Content-Length':form.getLengthSync()},timeout:60000,maxBodyLength:10*1024*1024,maxContentLength:1024*1024
      });
      const text=typeof result.data?.text==='string'?result.data.text.trim().slice(0,30000):'';
      if(!text){this.logger.warn(JSON.stringify({event:'dev_inbox_transcription',requestId,code:'empty_transcript',model}));throw failure('empty_transcript',422);}
      logOpenAIModel('dev-inbox-transcription',selection,undefined,'completed');
      return {text};
    }catch(e:any){
      logOpenAIModel('dev-inbox-transcription',selection,undefined,'failed',e);
      if(e instanceof HttpException)throw e;
      this.logger.warn(JSON.stringify({event:'dev_inbox_transcription',requestId,model,format:format[0],bytes:b.length,
        providerStatus:e?.response?.status||null,providerCode:safe(e?.response?.data?.error?.code),providerType:safe(e?.response?.data?.error?.type),
        providerRequestId:safe(e?.response?.headers?.['x-request-id']),transportCode:safe(e?.code)}));
      const status=e?.response?.status;
      const code=status===401?'provider_auth':status===403?'provider_access':status===404?'provider_model':status===429?'provider_quota_or_rate_limit':status===400?'provider_rejected_audio_or_config':'provider_failed';
      throw failure(code);
    }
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
      // Serialize access creation/revocation before locking the individual invite.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['dev-inbox:'+email]);
      const {rows}=await client.query(`SELECT conversation_id,email,admin_id,access_scope FROM dev_inbox_invitations WHERE token_hash=$1 AND email=$2 AND used_at IS NULL AND expires_at>now() FOR UPDATE`,[digest(token),email]);
      const inv=rows[0]; if(!inv) throw new BadRequestException('Invalid or expired invitation');
      let account=(await client.query('SELECT id,password_hash,active FROM dev_inbox_accounts WHERE email=$1',[email])).rows[0];
      if(account) {
        if(!account.active || !await bcrypt.compare(password,account.password_hash)) throw new UnauthorizedException('Use your existing Dev Inbox password');
      } else {
        passwordOf(password,true);
        account=(await client.query('INSERT INTO dev_inbox_accounts(email,password_hash) VALUES($1,$2) RETURNING id',[email,await bcrypt.hash(password,12)])).rows[0];
      }
      if(inv.access_scope==='all'){
        await client.query('INSERT INTO dev_inbox_ongoing_members(admin_id,account_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[inv.admin_id,account.id]);
      }else{
        const room=(await client.query('SELECT id,visibility,direct_recipient_id FROM dev_inbox_conversations WHERE id=$1 AND admin_id=$2 FOR UPDATE',[inv.conversation_id,inv.admin_id])).rows[0];
        if(!room)throw new BadRequestException('Invalid or expired invitation');
        if(room.visibility==='direct'){
          if(room.direct_recipient_id&&room.direct_recipient_id!==account.id)throw new BadRequestException('Invalid or expired invitation');
          if(!room.direct_recipient_id)await client.query('UPDATE dev_inbox_conversations SET direct_recipient_id=$2 WHERE id=$1',[room.id,account.id]);
        }
        await client.query('INSERT INTO dev_inbox_members(conversation_id,account_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[inv.conversation_id,account.id]);
      }
      await client.query('UPDATE dev_inbox_invitations SET used_at=now() WHERE token_hash=$1',[digest(token)]);
      return {token:await this.session(client,account.id),conversation_id:inv.conversation_id};
    });
  }
  async logout(a:InboxActor,authorization:string) {
    if(a.kind==='dev') await this.db.query('DELETE FROM dev_inbox_sessions WHERE token_hash=$1 AND account_id=$2',[digest(authorization.replace(/^Bearer /i,'')),a.id]);
    return {ok:true};
  }
}
