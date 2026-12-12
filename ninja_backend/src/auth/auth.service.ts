import { validTaboolaClick } from '../taboola/taboola.service';
import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import * as nodemailer from 'nodemailer';
import type { StringValue } from 'ms';
import { UsersService } from '../users/users.service';
import { DatabaseService } from '../database/database.service';
import { UserRole } from '../users/entities/user.entity';
import { SignupDto } from './dto/signup.dto';
import { LoginDto } from './dto/login.dto';
import { ConfigService } from '../config/config.service';
import { EventLoggerService } from '../analytics/events/event-logger.service';
import { captureSignupCountry } from '../common/signup-geo.util';
import { captureFirstTouch, captureLastTouch } from '../common/acquisition.util';
import { SecurityService } from './security.service';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly db: DatabaseService,
    private readonly eventLogger: EventLoggerService,
    private readonly security: SecurityService,
  ) {}

  async signup(
    signupDto: SignupDto,
    geo?: { country?: string | null; region?: string | null; ip?: string | null; origin?: string | null; referer?: string | null },
  ) {
    const { password, role } = signupDto;
    // Normalize the email so it is stored consistently and can always be matched
    // at login (avoids capitalized/whitespace mismatches).
    const email = (signupDto.email || '').trim().toLowerCase();

    // Check if user already exists
    const existingUser = await this.usersService.findByEmail(email);
    if (existingUser) {
      throw new ConflictException('User already exists');
    }

    // Validate role.
    if (!Object.values(UserRole).includes(role as UserRole)) {
      throw new UnauthorizedException('Invalid role');
    }
    // SECURITY: public self-signup may never assign a privileged role. These
    // roles unlock the admin or VA panels and must only be granted by an
    // existing admin through the role-guarded admin panel. Without this, anyone
    // could register with role:"admin" (or "developer"/"va") and self-escalate.
    const PRIVILEGED_ROLES: UserRole[] = [
      UserRole.SUPER_ADMIN,
      UserRole.ADMIN,
      UserRole.DEVELOPER,
      UserRole.VA,
      UserRole.VA_UPLOADER,
    ];
    if (PRIVILEGED_ROLES.includes(role as UserRole)) {
      throw new UnauthorizedException('This role cannot be assigned via signup');
    }

    // Source is first-touch product attribution, not the marketing channel.
    // Resolve before creating a user: a missing/invalid source must never create
    // a partial account, tenant or email that blocks subsequent retries.
    const sourceCandidates = [signupDto.originalSourceUrl, geo?.referer, geo?.origin];
    let sourceUrl: string | null = null;
    let platform: 'CRM' | 'Marketplace' | 'Vacation Rentals' | 'Charts' | null = null;
    for (const candidate of sourceCandidates) {
      if (typeof candidate !== 'string' || !candidate.trim()) continue;
      try {
        const parsed = new URL(candidate);
        if (!['https:', 'http:'].includes(parsed.protocol)) continue;
        const host = parsed.hostname.toLowerCase();
        let inferred: typeof platform = null;
        if (host === 'listoqasa.com' || host === 'www.listoqasa.com') {
          inferred = /vacation|alquileres-vacacionales|vacacional/i.test(parsed.pathname)
            ? 'Vacation Rentals' : 'Marketplace';
        } else if (host === 'cortexaaicrm.com' || host === 'www.cortexaaicrm.com') {
          inferred = /^\/charts(?:\/|$)/i.test(parsed.pathname) ? 'Charts' : 'CRM';
        } else if (['localhost', '127.0.0.1'].includes(host)) {
          const declared = signupDto.originalPlatform;
          if (declared === 'CRM' || declared === 'Marketplace' || declared === 'Vacation Rentals' || declared === 'Charts') {
            inferred = declared;
          }
        }
        if (!inferred) continue;
        // A declared subproduct can refine the host but never cross products.
        if (inferred === 'Marketplace' && signupDto.originalPlatform === 'Vacation Rentals') inferred = 'Vacation Rentals';
        if (inferred === 'CRM' && signupDto.originalPlatform === 'Charts') inferred = 'Charts';
        sourceUrl = parsed.href;
        platform = inferred;
        break;
      } catch { /* Ignore malformed / relative URLs; they cannot identify a site. */ }
    }
    if (!platform || !sourceUrl) {
      throw new BadRequestException('Full original website URL and valid platform are required for signup');
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Create user
    const user = await this.usersService.create({
      email,
      password: hashedPassword,
      role: role as UserRole,
      teamId: null,
      preferredLanguage: signupDto.language || null,
    });

    // Every customer account needs a tenant before onboarding can select a
    // workspace. /auth/signup historically left team_id NULL, which allowed the
    // customer to pay + verify successfully but made Finish Setup fail with
    // `(no_team)`. Provision the tenant here; access is still payment/entitlement
    // gated, so creating the tenant does not unlock CRM access.
    const teamName = `${email.split('@')[0] || 'My'}'s Team`;
    try {
      const teamId = await this.db.transaction(async (client) => {
        const teamResult = await client.query(
          `INSERT INTO teams (name, owner_id, seat_limit, created_at, updated_at)
           VALUES ($1, $2, 1, NOW(), NOW())
           RETURNING id`,
          [teamName, user.id],
        );
        const createdTeamId = teamResult.rows[0].id;
        // `admin` is accepted by the team_members schema; ownership itself is
        // authoritative on teams.owner_id and users.role='owner'.
        await client.query(
          `INSERT INTO team_members (team_id, user_id, role, status, created_at, updated_at)
           VALUES ($1, $2, 'admin', 'active', NOW(), NOW())
           ON CONFLICT (team_id, user_id)
           DO UPDATE SET status = 'active', updated_at = NOW()`,
          [createdTeamId, user.id],
        );
        await client.query(
          `UPDATE users SET team_id = $2, updated_at = NOW() WHERE id = $1`,
          [user.id, createdTeamId],
        );
        return createdTeamId;
      });
      // Persist the explicit CRM workspace on the authenticated account ID.
      // Never infer a workspace from the browser or modify privileged accounts.
      if (signupDto.selectedWorkspaceId && platform === 'CRM') {
        await this.db.query(
          `UPDATE users SET selected_workspace_id = $2, updated_at = NOW() WHERE id = $1`,
          [user.id, signupDto.selectedWorkspaceId],
        );
        user.selectedWorkspaceId = signupDto.selectedWorkspaceId;
      }
      user.teamId = teamId;
    } catch (err: any) {
      // Do not leave a half-created signup that can never be retried because the
      // email is already unique. Team creation is essential for customer flow.
      await this.db.query(`DELETE FROM users WHERE id = $1`, [user.id]).catch(() => {});
      this.logger.error(`signup tenant provisioning failed for ${user.id}: ${err?.message}`);
      throw new BadRequestException('Account workspace could not be created. Please retry.');
    }

    // Registration country (best-effort, non-blocking): Cloudflare country header
    // first, IP fallback. Never blocks or fails signup; missing shows as Unknown.
    void captureSignupCountry(this.db, user.id, geo || {});

    // Persist verified source after user/tenant creation; values were validated
    // before any database writes and must not overwrite an existing first touch.
    await this.db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS original_platform TEXT`);
    await this.db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS original_source_url TEXT`);
    await this.db.query(
      `UPDATE users SET original_platform = COALESCE(NULLIF(original_platform, ''), $2),
                        original_source_url = COALESCE(NULLIF(original_source_url, ''), $3)
       WHERE id = $1`, [user.id, platform, sourceUrl],
    );

    if (platform === 'CRM' && validTaboolaClick(signupDto.taboolaClickId)) {
      await this.db.query('UPDATE users SET taboola_click_id=$2 WHERE id=$1 AND taboola_click_id IS NULL', [user.id, validTaboolaClick(signupDto.taboolaClickId)]);
    }

    // Where this customer originally came from, when the browser sends it.
    // Write-once, so a later visit through another channel cannot replace it.
    if (platform === 'Charts') {
      await this.db.query(`CREATE TABLE IF NOT EXISTS charts_marketing_preferences (
        user_id uuid PRIMARY KEY REFERENCES users(id), opted_in boolean NOT NULL DEFAULT false,
        updated_at timestamptz NOT NULL DEFAULT now())`);
      await this.db.query(`INSERT INTO charts_marketing_preferences(user_id,opted_in) VALUES($1,$2)
        ON CONFLICT(user_id) DO NOTHING`, [user.id, signupDto.marketingConsent === true]);
    }
    void captureFirstTouch(this.db, user.id, signupDto);

    // And the visit that brought them back today, stored beside it rather than
    // over it, so both the original and the closing source are known.
    void captureLastTouch(this.db, user.id, signupDto);

    // Persist marketplace customer name on the canonical user record.
    const fullName = String(signupDto.fullName || '').trim();
    if (fullName) {
      if (fullName.length > 160) throw new BadRequestException('Full name is too long');
      await this.db.query('UPDATE users SET name = $2, updated_at = NOW() WHERE id = $1', [user.id, fullName]);
      user.name = fullName;
    }

    // Preserve phone entered at the Ecuador pre-signup step in the user profile.
    const phone = String(signupDto.phone || '').trim();
    if (phone) {
      if (phone.length > 40 || phone.replace(/\D/g, '').length < 7) {
        throw new BadRequestException('Invalid phone number');
      }
      await this.db.query('UPDATE users SET phone = $2, updated_at = NOW() WHERE id = $1', [user.id, phone]);
      user.phone = phone;
    }

    // Generate tokens
    const tokens = await this.generateTokens(user);

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name ?? null,
        phone: user.phone ?? null,
        role: user.role,
        teamId: user.teamId,
        paymentStatus: user.paymentStatus ?? null,
        plan: user.plan ?? null,
        selectedPlan: user.selectedPlan ?? null,
        selectedWorkspaceId: user.selectedWorkspaceId ?? null,
        emailVerifiedAt: user.emailVerifiedAt ?? null,
        accountStatus: user.accountStatus ?? null,
        paymentConfirmedAt: user.paymentConfirmedAt ?? null,
        preferredLanguage: user.preferredLanguage ?? 'en',
        landingPage: user.landingPage ?? null,
      },
      ...tokens,
    };
  }

  async login(loginDto: LoginDto, meta: any = {}) {
    try {
      const { email, password } = loginDto;

      const user = await this.usersService.findByEmail(email);
      if (!user) {
        throw new UnauthorizedException('Invalid credentials');
      }

      if (!user.isActive) {
        throw new UnauthorizedException('Account is inactive');
      }

      const isPasswordValid = await bcrypt.compare(password, user.password);
      if (!isPasswordValid) {
        throw new UnauthorizedException('Invalid credentials');
      }

      if (await this.security.needs2fa(user.id)) {
        const challengeToken = this.jwtService.sign(
          { id: user.id, purpose: '2fa_login' },
          {
            secret: this.configService.getRequired('JWT_SECRET'),
            expiresIn: '5m',
          },
        );
        return { requiresTwoFactor: true, challengeToken };
      }

      const sessionId = await this.security.createSession(user.id, meta);
      const tokens = await this.generateTokens(user, sessionId);
      await this.security.activity(
        user.id,
        'successful_sign_in',
        'Successful sign-in',
        meta,
      );

      await this.eventLogger.logUserLoggedIn(user.id, user.teamId);

      // Best-effort: record last activity so the admin "Last Active" reflects the
      // most recent login. Never block or fail login over this.
      this.db
        .query(`UPDATE users SET last_seen_at = NOW() WHERE id = $1`, [user.id])
        .catch(() => {});

      return {
        user: {
          id: user.id,
          email: user.email,
          name: user.name ?? null,
          phone: user.phone ?? null,
          role: user.role,
          teamId: user.teamId,
          paymentStatus: user.paymentStatus ?? null,
          plan: user.plan ?? null,
          selectedPlan: user.selectedPlan ?? null,
        selectedWorkspaceId: user.selectedWorkspaceId ?? null,
        emailVerifiedAt: user.emailVerifiedAt ?? null,
        accountStatus: user.accountStatus ?? null,
        paymentConfirmedAt: user.paymentConfirmedAt ?? null,
        preferredLanguage: user.preferredLanguage ?? 'en',
        landingPage: user.landingPage ?? null,
          ...(await this.usersService.internalAccess(user.id)),
        },
        ...tokens,
      };
    } catch (err) {
      console.error('LOGIN ERROR:', err);
      throw err;
    }
  }

  async refreshToken(refreshToken: string) {
    try {
      const secret = this.configService.getRequired('JWT_REFRESH_SECRET');
      const payload = this.jwtService.verify(refreshToken, { secret });

      const user = await this.usersService.findById(payload.id);

      if (
        payload.sid &&
        !(await this.security.sessionValid(payload.id, payload.sid))
      ) {
        throw new UnauthorizedException('Session has been signed out');
      }

      if (!user || !user.isActive) {
        throw new UnauthorizedException('Invalid token');
      }

      return await this.generateTokens(user, payload.sid);
    } catch (error) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }

  private async generateTokens(user: any, sessionId?: string) {
    // Get user's token version and team token version
    // Fallback to default values if columns don't exist (for backward compatibility)
    let tokenVersion = 1;
    let teamTokenVersion = 0;

    try {
      const { rows: userRows } = await this.db.query(
        `SELECT u.token_version, COALESCE(t.token_version, 0) as team_token_version
         FROM users u
         LEFT JOIN teams t ON t.id = u.team_id
         WHERE u.id = $1`,
        [user.id],
      );

      if (userRows.length > 0) {
        tokenVersion = userRows[0]?.token_version ?? 1;
        teamTokenVersion = userRows[0]?.team_token_version ?? 0;
      }
    } catch (error: any) {
      // If columns don't exist yet (migration not run), use defaults
      if (error.code === '42703') { // undefined_column
        console.warn('token_version columns not found - using defaults. Run migration 004_production_readiness.sql');
        tokenVersion = 1;
        teamTokenVersion = 0;
      } else {
        throw error;
      }
    }

    const payload = { 
      id: user.id, 
      email: user.email, 
      role: user.role,
      tokenVersion,
      teamTokenVersion,
      sid: sessionId || undefined,
    };

    const accessToken = this.jwtService.sign(payload, {
      secret: this.configService.getRequired('JWT_SECRET'),
      expiresIn: (this.configService.get('JWT_EXPIRES_IN') || '15m') as StringValue,
    });

    const refreshToken = this.jwtService.sign(
      { id: user.id, tokenVersion, teamTokenVersion, sid: sessionId || undefined },
      {
        secret: this.configService.getRequired('JWT_REFRESH_SECRET'),
        expiresIn: (this.configService.get('JWT_REFRESH_EXPIRES_IN') || '7d') as StringValue,
      },
    );

    return {
      accessToken,
      refreshToken,
    };
  }

  async completeTwoFactorLogin(
    challengeToken: string,
    code: string,
    meta: any = {},
  ) {
    let payload: any;

    try {
      payload = this.jwtService.verify(challengeToken, {
        secret: this.configService.getRequired('JWT_SECRET'),
      });
    } catch {
      throw new UnauthorizedException(
        'Two-factor challenge expired. Please sign in again.',
      );
    }

    if (payload?.purpose !== '2fa_login' || !payload?.id) {
      throw new UnauthorizedException('Invalid two-factor challenge.');
    }

    const verified = await this.security.verifySecondFactor(payload.id, code);
    if (!verified) {
      throw new UnauthorizedException(
        'Invalid authentication or recovery code.',
      );
    }

    const user = await this.usersService.findById(payload.id);
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid account.');
    }

    const sessionId = await this.security.createSession(user.id, meta);
    const tokens = await this.generateTokens(user, sessionId);

    await this.security.activity(
      user.id,
      'successful_sign_in',
      'Successful sign-in with two-factor authentication',
      meta,
    );
    await this.eventLogger.logUserLoggedIn(user.id, user.teamId);

    this.db
      .query(`UPDATE users SET last_seen_at = NOW() WHERE id = $1`, [user.id])
      .catch(() => {});

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name ?? null,
        phone: user.phone ?? null,
        role: user.role,
        teamId: user.teamId,
        paymentStatus: user.paymentStatus ?? null,
        plan: user.plan ?? null,
        selectedPlan: user.selectedPlan ?? null,
        selectedWorkspaceId: user.selectedWorkspaceId ?? null,
        emailVerifiedAt: user.emailVerifiedAt ?? null,
        accountStatus: user.accountStatus ?? null,
        paymentConfirmedAt: user.paymentConfirmedAt ?? null,
        preferredLanguage: user.preferredLanguage ?? 'en',
        landingPage: user.landingPage ?? null,
        ...(await this.usersService.internalAccess(user.id)),
      },
      ...tokens,
    };
  }

  async validateUser(userId: string) {
    const user = await this.usersService.findById(userId);
    if (!user || !user.isActive) {
      return null;
    }
    return user;
  }

  async loginById(userId: string) {
    const user = await this.usersService.findById(userId);

    if (!user || !user.isActive) {
      throw new UnauthorizedException();
    }

    const tokens = await this.generateTokens(user);

    this.db
      .query(`UPDATE users SET last_seen_at = NOW() WHERE id = $1`, [userId])
      .catch(() => {});

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name ?? null,
        phone: user.phone ?? null,
        role: user.role,
        teamId: user.teamId,
        paymentStatus: user.paymentStatus ?? null,
        plan: user.plan ?? null,
        selectedPlan: user.selectedPlan ?? null,
        selectedWorkspaceId: user.selectedWorkspaceId ?? null,
      },
    };
  }

  // Start a password reset: store a hashed one-time token and email a link.
  // Always returns a generic response so we never reveal whether an email exists.
  async forgotPassword(
    email: string,
    resetPath: '/reset-password' | '/e-commerce/reset-password' | '/charts/reset-password/' = '/reset-password',
  ) {
    const normalized = (email || '').trim().toLowerCase();
    const genericResponse = {
      success: true,
      message:
        'If an account exists for that email, a password reset link has been sent.',
    };

    const user = await this.usersService.findByEmail(normalized);
    if (!user) return genericResponse;

    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await this.db.query(
      `UPDATE users
       SET reset_token_hash = $1, reset_token_expires_at = $2, updated_at = NOW()
       WHERE id = $3`,
      [tokenHash, expiresAt, user.id],
    );

    const frontendUrl = (
      this.configService.get('FRONTEND_URL') || 'https://www.cortexaaicrm.com'
    )
      .split(',')[0]
      .trim();
    const resetUrl = `${frontendUrl}${resetPath}?token=${encodeURIComponent(token)}`;

    await this.sendResetEmail(user.email, resetUrl);
    return genericResponse;
  }

  // Complete a reset: verify the token, set the new password, clear the token,
  // and bump token_version so any existing sessions are invalidated.
  async resetPassword(token: string, newPassword: string) {
    if (!token) throw new BadRequestException('Reset token is required');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const hashed = await bcrypt.hash(newPassword, 10);

    // Consume the reset token atomically. This prevents two simultaneous uses of
    // the same link from both succeeding (SELECT + UPDATE would have a race).
    const { rows } = await this.db.query(
      `UPDATE users
       SET password = $1,
           reset_token_hash = NULL,
           reset_token_expires_at = NULL,
           token_version = COALESCE(token_version, 1) + 1,
           updated_at = NOW()
       WHERE reset_token_hash = $2
         AND reset_token_expires_at > NOW()
       RETURNING id`,
      [hashed, tokenHash],
    );
    if (!rows.length) {
      throw new BadRequestException(
        'This reset link is invalid or has expired. Please request a new one.',
      );
    }

    const userId = rows[0].id;

    // A password reset is an account-recovery event. Revoke every existing
    // session as well as bumping token_version above. This is required because a
    // previously issued refresh token must not be able to create a fresh session
    // after the password has been changed.
    await this.db.query(
      `UPDATE auth_sessions
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    await this.security.passwordChanged(userId, { source: 'password_reset' });

    return {
      success: true,
      message: 'Your password has been reset. Please sign in.',
    };
  }

  // Change the password for an already-authenticated user. Verifies the current
  // password, sets the new one, and bumps token_version so any OTHER existing
  // sessions are invalidated. A fresh session is re-issued for the caller so the
  // current session stays valid.
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await this.usersService.findById(userId);
    if (!user) throw new UnauthorizedException();
    const ok = await bcrypt.compare(currentPassword, user.password);
    if (!ok) throw new BadRequestException('Your current password is incorrect.');
    const hashed = await bcrypt.hash(newPassword, 10);
    await this.db.query(
      `UPDATE users SET password = $1, token_version = COALESCE(token_version, 1) + 1, updated_at = NOW() WHERE id = $2`,
      [hashed, userId],
    );
    // Record the event and issue a new current session after token_version changes.
    await this.security.passwordChanged(userId);
    const sessionId = await this.security.createSession(userId, {});
    const tokens = await this.generateTokens(user, sessionId);
    return { success: true, message: 'Password updated successfully.', ...tokens };
  }

  // Send the reset email via the platform SMTP sender. Best-effort: a missing or
  // failing SMTP config must not change the generic forgot-password response,
  // but we log it so delivery problems are visible.
  private async sendResetEmail(to: string, resetUrl: string) {
    try {
      const host = this.configService.get('SMTP_HOST');
      const user = this.configService.get('SMTP_USER');
      const pass = this.configService.get('SMTP_PASS');
      const from = this.configService.get('EMAIL_FROM') || user;
      const port = Number(this.configService.get('SMTP_PORT')) || 587;

      if (!host || !user || !pass || !from) {
        this.logger.warn(
          'Password reset email not sent: SMTP is not configured (set SMTP_HOST, SMTP_USER, SMTP_PASS, EMAIL_FROM).',
        );
        return;
      }

      const transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
      });

      const html = `
        <div style="font-family:Arial,sans-serif;font-size:15px;color:#111">
          <h2 style="margin:0 0 12px">Reset your CORTEXA password</h2>
          <p>We received a request to reset your password. Click the button below to set a new one. This link expires in 1 hour.</p>
          <p style="margin:20px 0">
            <a href="${resetUrl}" style="background:#2563eb;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">Reset password</a>
          </p>
          <p style="color:#64748b;font-size:13px">If you did not request this, you can safely ignore this email.</p>
          <p style="color:#94a3b8;font-size:12px;word-break:break-all">${resetUrl}</p>
        </div>`;

      await transporter.sendMail({
        from,
        to,
        subject: 'Reset your CORTEXA password',
        text: `Reset your password using this link (expires in 1 hour): ${resetUrl}`,
        html,
      });
    } catch (err: any) {
      this.logger.error(`Failed to send password reset email: ${err?.message}`);
    }
  }
}

