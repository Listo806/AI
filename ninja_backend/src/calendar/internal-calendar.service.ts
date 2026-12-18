import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../database/database.service';

const TYPES = ['showing','consultation','call','meeting','other'];
const STATUSES = ['pending','confirmed','completed','canceled'];
const OWNER_ACCESS = `EXISTS (SELECT 1 FROM internal_user_access ia JOIN users u ON u.id=ia.user_id
  WHERE ia.user_id=$1 AND ia.status='active' AND ia.internal_role IN ('super_admin','admin') AND u.is_active=true)`;

@Injectable()
export class InternalCalendarService {
  constructor(private readonly db: DatabaseService) {}

  // Same client-side shape as a CRM appointment; no customer or team identity.
  private serialize(row: any) {
    return {
      id:row.id, calendarScope:'personal', teamId:null, workspaceInstanceId:null,
      createdBy:row.owner_user_id, assignedTo:row.owner_user_id,
      leadId:null,contactId:null,propertyId:null,
      title:row.title,type:row.type,status:row.status,location:row.location,notes:row.notes,
      attendeeName:row.attendee_name,attendeeEmail:row.attendee_email,
      startAt:row.start_at,endAt:row.end_at,timezone:row.timezone,allDay:row.all_day,
      reminderMinutesBefore:0,reminderSentAt:null,googleEventId:null,
      createdAt:row.created_at,updatedAt:row.updated_at,
    };
  }

  private date(value: any, label: string): string {
    if (typeof value !== 'string' && !(value instanceof Date)) throw new BadRequestException(label+' is required');
    const d = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(d.getTime())) throw new BadRequestException(label+' is invalid');
    return d.toISOString();
  }

  private text(value: any, max: number): string | null {
    if (value == null || value === '') return null;
    if (typeof value !== 'string' || value.length > max) throw new BadRequestException('Appointment field is invalid or too long');
    return value.trim() || null;
  }

  private input(ownerId: string, body: any, existing?: any) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Appointment is required');
    if (body.calendarScope !== 'personal' || body.workspaceInstanceId != null ||
        body.teamId != null || body.ownerId != null || body.ownerUserId != null ||
        body.leadId || body.contactId || body.propertyId || (body.assignedTo && body.assignedTo !== ownerId)) {
      throw new ForbiddenException('Personal calendar cannot link customer records, another owner or a workspace');
    }
    if (body.reminderMinutesBefore != null && Number(body.reminderMinutesBefore) !== 0) {
      throw new BadRequestException('Personal calendar does not send team email reminders');
    }
    const value = (key: string, col: string, fallback: any = null) =>
      body[key] !== undefined ? body[key] : existing?.[col] ?? fallback;
    const title = this.text(value('title','title'),500);
    if (!title) throw new BadRequestException('Title is required');
    const type = value('type','type','other'), status = value('status','status','confirmed');
    if (!TYPES.includes(type) || !STATUSES.includes(status)) throw new BadRequestException('Invalid appointment type or status');
    const start = this.date(value('startAt','start_at'),'Start');
    const end = this.date(value('endAt','end_at'),'End');
    if (new Date(end) <= new Date(start)) throw new BadRequestException('End time must be after start time');
    const email = this.text(value('attendeeEmail','attendee_email'),320);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Invalid attendee email');
    return [title,type,status,this.text(value('location','location'),2000),this.text(value('notes','notes'),20000),
      this.text(value('attendeeName','attendee_name'),500),email,start,end,this.text(value('timezone','timezone'),128),Boolean(value('allDay','all_day',false))];
  }

  private async owned(ownerId:string,id:string) {
    const result=await this.db.query(`SELECT * FROM internal_calendar_appointments WHERE owner_user_id=$1 AND id=$2 AND ${OWNER_ACCESS}`,[ownerId,id]);
    if(!result.rows.length) throw new NotFoundException('Appointment not found');
    return result.rows[0];
  }

  private audit(action:string,ownerId:string) {
    return JSON.stringify([{id:randomUUID(),action,actorId:ownerId,createdAt:new Date().toISOString(),detail:null}]);
  }

  async list(ownerId:string,from?:string,to?:string) {
    const params:any[]=[ownerId];
    const conditions=['owner_user_id=$1',OWNER_ACCESS];
    if(from){params.push(this.date(from,'From'));conditions.push(`end_at > $${params.length}`);}
    if(to){params.push(this.date(to,'To'));conditions.push(`start_at < $${params.length}`);}
    const result=await this.db.query(`SELECT * FROM internal_calendar_appointments WHERE ${conditions.join(' AND ')} ORDER BY start_at,id`,params);
    return result.rows.map(r=>this.serialize(r));
  }

  async stats(ownerId:string,from?:string,to?:string) {
    const params:any[]=[ownerId];
    const conditions=['owner_user_id=$1',OWNER_ACCESS];
    if(from){params.push(this.date(from,'From'));conditions.push(`start_at >= $${params.length}`);}
    if(to){params.push(this.date(to,'To'));conditions.push(`start_at < $${params.length}`);}
    const result=await this.db.query(`SELECT count(*)::int AS total,
      count(*) FILTER(WHERE status='confirmed')::int AS confirmed,
      count(*) FILTER(WHERE status='pending')::int AS pending,
      count(*) FILTER(WHERE status='completed')::int AS completed,
      count(*) FILTER(WHERE status='canceled')::int AS canceled
      FROM internal_calendar_appointments WHERE ${conditions.join(' AND ')}`,params);
    return result.rows[0];
  }

  async members(ownerId:string) {
    const result=await this.db.query(`SELECT id,COALESCE(NULLIF(name,''),email) AS name,email FROM users WHERE id=$1 AND ${OWNER_ACCESS}`,[ownerId]);
    return result.rows;
  }

  async create(ownerId:string,body:any) {
    const values=this.input(ownerId,body);
    const result=await this.db.query(`INSERT INTO internal_calendar_appointments
      (owner_user_id,title,type,status,location,notes,attendee_name,attendee_email,start_at,end_at,timezone,all_day,activity)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb WHERE ${OWNER_ACCESS} RETURNING *`,
      [ownerId,...values,this.audit('created',ownerId)]);
    if(!result.rows.length) throw new ForbiddenException('Active internal admin access required');
    return this.serialize(result.rows[0]);
  }

  async update(ownerId:string,id:string,body:any) {
    const existing=await this.owned(ownerId,id);
    const values=this.input(ownerId,body,existing);
    const moved=new Date(values[7] as string).getTime()!==new Date(existing.start_at).getTime() ||
      new Date(values[8] as string).getTime()!==new Date(existing.end_at).getTime();
    const action=values[2]==='canceled' && existing.status!=='canceled'?'canceled':moved?'rescheduled':'updated';
    const result=await this.db.query(`UPDATE internal_calendar_appointments SET
      title=$3,type=$4,status=$5,location=$6,notes=$7,attendee_name=$8,attendee_email=$9,
      start_at=$10,end_at=$11,timezone=$12,all_day=$13,
      activity=activity || $14::jsonb,updated_at=now()
      WHERE owner_user_id=$1 AND id=$2 AND ${OWNER_ACCESS} RETURNING *`,
      [ownerId,id,...values,this.audit(action,ownerId)]);
    if(!result.rows.length) throw new NotFoundException('Appointment not found');
    return this.serialize(result.rows[0]);
  }

  async remove(ownerId:string,id:string) {
    const result=await this.db.query(`DELETE FROM internal_calendar_appointments WHERE owner_user_id=$1 AND id=$2 AND ${OWNER_ACCESS} RETURNING id`,[ownerId,id]);
    if(!result.rows.length) throw new NotFoundException('Appointment not found');
    return {success:true};
  }

  async activity(ownerId:string,id:string) {
    const row=await this.owned(ownerId,id);
    const [owner]=await this.members(ownerId);
    if(!owner) throw new ForbiddenException('Active internal admin access required');
    return (Array.isArray(row.activity)?row.activity:[]).slice().reverse().map(event=>({...event,actorName:owner.name||'Admin'}));
  }
}
