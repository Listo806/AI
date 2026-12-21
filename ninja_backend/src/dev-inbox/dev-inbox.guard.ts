import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'crypto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { InternalAdminGuard } from '../admin/internal-admin.guard';
import { DatabaseService } from '../database/database.service';

export type InboxActor = { id: string; kind: 'admin' | 'dev'; name: string; role?: 'dev_inbox_only' | 'admin' | 'super_admin' };
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');

@Injectable()
export class DevInboxGuard implements CanActivate {
  constructor(private db: DatabaseService, private jwt: JwtAuthGuard, private internal: InternalAdminGuard) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const match = /^Bearer (.+)$/i.exec(String(req.headers.authorization || ''));
    if (!match) throw new UnauthorizedException();
    const token = match[1];
    // Separate opaque credentials: never issue a CRM JWT or create a CRM user for invitees.
    if (token.startsWith('di_')) {
      if (!/^di_[a-f0-9]{64}$/.test(token)) throw new UnauthorizedException();
      const { rows } = await this.db.query(`SELECT a.id,a.email FROM dev_inbox_sessions s
        JOIN dev_inbox_accounts a ON a.id=s.account_id
        WHERE s.token_hash=$1 AND s.expires_at>now() AND a.active`, [digest(token)]);
      if (!rows[0]) throw new UnauthorizedException('Dev Inbox session expired');
      req.inboxActor = { id: rows[0].id, kind: 'dev', name: rows[0].email, role: 'dev_inbox_only' };
      return true;
    }
    if (!(await this.jwt.canActivate(context))) throw new UnauthorizedException();
    // Re-check the signed-in CRM user against active internal_user_access.
    // No hard-coded UUID, no client-provided owner ID, no Super Admin bypass.
    if (!(await this.internal.canActivate(context))) throw new ForbiddenException();
    const user = req.user;
    if (!user?.id || !['admin', 'super_admin'].includes(user.internalRole)) {
      throw new ForbiddenException('Active Admin internal access is required');
    }
    req.inboxActor = { id: user.id, kind: 'admin', name: user.name || user.email || 'Admin', role: user.internalRole };
    return true;
  }
}
