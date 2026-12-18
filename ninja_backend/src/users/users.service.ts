import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { User, UserRole } from './entities/user.entity';

@Injectable()
export class UsersService {
  private lifecycleColsReady = false;

  constructor(private readonly db: DatabaseService) {}

  // Self-healing: the email/language columns ship in migration 101 but migrations
  // are not auto-run here, so ensure they exist before we write to them.
  private async ensureLifecycleColumns(): Promise<void> {
    if (this.lifecycleColsReady) return;
    await this.db.query(
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_language VARCHAR(5) DEFAULT 'en'`,
    );
    await this.db.query(
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS welcome_email_sent_at TIMESTAMPTZ`,
    );
    await this.db.query(
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS abandoned_email_sent_at TIMESTAMPTZ`,
    );
    await this.db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ`);
    await this.db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status VARCHAR(48) DEFAULT 'registered'`);
    await this.db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS payment_confirmed_at TIMESTAMPTZ`);
    await this.db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS account_activated_at TIMESTAMPTZ`);
    this.lifecycleColsReady = true;
  }

  async create(data: {
    email: string;
    password: string;
    role: UserRole;
    teamId?: string | null;
    preferredLanguage?: string | null;
  }): Promise<User> {
    await this.ensureLifecycleColumns();
    const lang = ['en', 'es', 'pt'].includes(String(data.preferredLanguage))
      ? data.preferredLanguage
      : 'en';
    try {
      const { rows } = await this.db.query(
        `INSERT INTO users (email, password, role, team_id, preferred_language, is_active, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, true, NOW(), NOW())
         RETURNING id, email, role, team_id as "teamId", is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"`,
        [data.email.trim().toLowerCase(), data.password, data.role, data.teamId || null, lang],
      );
      return rows[0];
    } catch (error: any) {
      // The database unique index is the final authority. The pre-check in
      // AuthService is useful for UX, but two concurrent signup requests can
      // both pass it before either INSERT commits. Convert that race into the
      // same safe 409 response instead of creating two customer accounts.
      if (error?.code === '23505') {
        throw new ConflictException('User already exists');
      }
      throw error;
    }
  }

  async findByEmail(email: string): Promise<User | null> {
    // Case-insensitive so a capitalized-at-signup email still matches a
    // lowercase login (mobile keyboards auto-capitalize email fields).
    const { rows } = await this.db.query(
      `SELECT id, email, name, phone, password, role, team_id as "teamId", is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt", payment_status as "paymentStatus", plan, selected_plan as "selectedPlan", email_verified_at as "emailVerifiedAt", account_status as "accountStatus", payment_confirmed_at as "paymentConfirmedAt", account_activated_at as "accountActivatedAt", preferred_language as "preferredLanguage", landing_page as "landingPage", selected_workspace_id as "selectedWorkspaceId"
       FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
      [email],
    );
    return rows[0] || null;
  }

  /**
   * Cortexa INTERNAL access for an account: the active internal_user_access
   * role, or the legacy privileged users.role while that table is absent.
   * Internal staff are never customers: no activation fee, no trial checks,
   * no subscription checks, no checkout redirects.
   */
  async internalAccess(id: string): Promise<{ internalRole: string | null; isInternal: boolean }> {
    const legacy = async () => {
      try {
        const { rows } = await this.db.query(`SELECT role FROM users WHERE id = $1`, [id]);
        const role = String(rows[0]?.role || '').toLowerCase();
        return ['super_admin', 'admin', 'developer'].includes(role) ? role : null;
      } catch {
        return null;
      }
    };
    try {
      const { rows } = await this.db.query(
        `SELECT internal_role, status FROM internal_user_access WHERE user_id = $1`,
        [id],
      );
      const row = rows[0];
      if (row && String(row.status) === 'active' && row.internal_role) {
        return { internalRole: String(row.internal_role), isInternal: true };
      }
      // A row that exists but is not active is a deliberate revocation.
      if (row) return { internalRole: null, isInternal: false };
      const l = await legacy();
      return { internalRole: l, isInternal: !!l };
    } catch (err: any) {
      // Table not present yet (fresh environment): fall back to the legacy role.
      const l = await legacy();
      return { internalRole: l, isInternal: !!l };
    }
  }

  async findById(id: string): Promise<User | null> {
    const { rows } = await this.db.query(
      `SELECT id, email, name, phone, password, role, team_id as "teamId", is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt", payment_status as "paymentStatus", plan, selected_plan as "selectedPlan", email_verified_at as "emailVerifiedAt", account_status as "accountStatus", payment_confirmed_at as "paymentConfirmedAt", account_activated_at as "accountActivatedAt", preferred_language as "preferredLanguage", landing_page as "landingPage", selected_workspace_id as "selectedWorkspaceId"
       FROM users WHERE id = $1`,
      [id],
    );
    return rows[0] || null;
  }

  async findProfileById(id: string): Promise<Omit<User, 'password'> | null> {
    const { rows } = await this.db.query(
      `SELECT id, email, name, phone, job_title AS "jobTitle", avatar_url AS "avatarUrl", role, team_id as "teamId", is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt", payment_status as "paymentStatus", plan, selected_plan as "selectedPlan", email_verified_at as "emailVerifiedAt", account_status as "accountStatus", payment_confirmed_at as "paymentConfirmedAt", account_activated_at as "accountActivatedAt", preferred_language as "preferredLanguage", landing_page as "landingPage", selected_workspace_id as "selectedWorkspaceId"
       FROM users WHERE id = $1`,
      [id],
    );
    return rows[0] || null;
  }

  async accountTeamRole(userId: string, teamId: string | null): Promise<string | null> {
    if (!teamId) return null;
    const { rows } = await this.db.query(
      `SELECT CASE WHEN t.owner_id=$1 THEN 'owner' ELSE m.role::text END AS role
         FROM teams t
         LEFT JOIN team_members m ON m.team_id=t.id AND m.user_id=$1 AND lower(m.status::text)='active'
        WHERE t.id=$2 AND (t.owner_id=$1 OR m.user_id IS NOT NULL) LIMIT 1`,
      [userId, teamId],
    );
    return rows[0]?.role || null;
  }

  async update(id: string, data: Partial<User & { teamId: string | null; isActive: boolean }>): Promise<User> {
    const updates: string[] = [];
    const values: any[] = [];
    let paramCount = 1;
    let shouldInvalidateTokens = false;

    if (data.email !== undefined) {
      updates.push(`email = $${paramCount++}`);
      values.push(data.email);
    }
    if (data.password !== undefined) {
      updates.push(`password = $${paramCount++}`);
      values.push(data.password);
    }
    if (data.role !== undefined) {
      updates.push(`role = $${paramCount++}`);
      values.push(data.role);
      shouldInvalidateTokens = true; // Role change invalidates tokens
    }
    if (data.teamId !== undefined) {
      updates.push(`team_id = $${paramCount++}`);
      values.push(data.teamId);
      shouldInvalidateTokens = true; // Team change invalidates tokens
    }
    if (data.isActive !== undefined) {
      updates.push(`is_active = $${paramCount++}`);
      values.push(data.isActive);
      shouldInvalidateTokens = true; // Active status change invalidates tokens
    }

    if (updates.length === 0) {
      return this.findById(id) as Promise<User>;
    }

    // Increment token_version to invalidate existing tokens when critical changes occur
    if (shouldInvalidateTokens) {
      updates.push(`token_version = token_version + 1`);
    }

    updates.push(`updated_at = NOW()`);
    values.push(id);

    const { rows } = await this.db.query(
      `UPDATE users SET ${updates.join(', ')} WHERE id = $${paramCount}
       RETURNING id, email, role, team_id as "teamId", is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"`,
      values,
    );
    return rows[0];
  }

  /**
   * Update current user's profile. Used by PATCH /users/me; role and email are not writable.
   */
  async updateProfile(
    userId: string,
    dto: { name?: string | null; phone?: string | null; jobTitle?: string | null; avatarUrl?: string | null },
  ): Promise<User> {
    const updates: string[] = [];
    const values: any[] = [];
    let paramCount = 1;

    if (dto.name !== undefined) {
      updates.push(`name = $${paramCount++}`);
      values.push(dto.name || null);
    }
    if (dto.phone !== undefined) {
      updates.push(`phone = $${paramCount++}`);
      values.push(dto.phone || null);
    }

    if (dto.jobTitle !== undefined) {
      updates.push(`job_title = $${paramCount++}`);
      values.push(dto.jobTitle?.trim() || null);
    }
    if (dto.avatarUrl !== undefined) {
      if (dto.avatarUrl !== null) {
        const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dto.avatarUrl);
        if (!match || dto.avatarUrl.length > 262144) throw new BadRequestException('Invalid profile photo');
        const jpg = Buffer.from(match[1], 'base64');
        if (jpg.length < 4 || jpg.toString('base64') !== match[1] || jpg[0] !== 0xff || jpg[1] !== 0xd8 ||
            jpg[jpg.length - 2] !== 0xff || jpg[jpg.length - 1] !== 0xd9) {
          throw new BadRequestException('Invalid JPEG profile photo');
        }
      }
      updates.push(`avatar_url = $${paramCount++}`);
      values.push(dto.avatarUrl);
    }

    if (updates.length === 0) {
      return this.findById(userId) as Promise<User>;
    }

    updates.push(`updated_at = NOW()`);
    values.push(userId);

    const { rows } = await this.db.query(
      `UPDATE users SET ${updates.join(', ')} WHERE id = $${paramCount}
       RETURNING id, email, name, phone, job_title AS "jobTitle", avatar_url AS "avatarUrl", role, team_id as "teamId", is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"`,
      values,
    );
    return rows[0];
  }

  
}

