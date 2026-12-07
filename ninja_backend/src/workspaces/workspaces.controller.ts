import {
  Controller,
  Get,
  Post,
  Delete,
  Put,
  Body,
  Param,
  ParseUUIDPipe,
  UseGuards,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { WorkspaceBillingQuoteService } from './workspace-billing-quote.service';
import { DatabaseService } from '../database/database.service';
import { WorkspaceEntitlementsService } from './workspace-entitlements.service';
import {
  WORKSPACE_CATALOG,
  getWorkspace,
  getLockedWorkspaceIds,
  isWorkspaceLocked,
} from './workspace-registry';

// Workspace access endpoints. Customer-facing workspace selection is now attached
// directly to the customer's active CRM subscription. Existing Paddle-backed
// entitlement rows remain supported for legacy customers, but selecting the one
// Workspace included with the CRM plan never opens a separate checkout.
@ApiTags('workspaces')
@ApiBearerAuth('JWT-auth')
@Controller('workspaces')
@UseGuards(JwtAuthGuard)
export class WorkspacesController {
  constructor(
    private readonly entitlements: WorkspaceEntitlementsService,
    private readonly db: DatabaseService,
  ) {}

  // Workspace purchases are billing actions. Platform super-admins may access
  // every workspace without buying it; customer purchases must be made by the
  // owning account or an active team owner/admin. Do not rely on users.role alone:
  // normal customer owners are commonly users.role='user'.
  private async assertWorkspaceBillingAdmin(user: any, teamId: string) {
    if (!user?.id || !teamId) throw new ForbiddenException('Account required');
    const { rows } = await this.db.query(`SELECT 1 FROM teams t WHERE t.id=$1 AND (t.owner_id=$2 OR EXISTS (
      SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=$2
      AND lower(m.status::text)='active' AND lower(m.role::text)='admin' AND m.workspace_billing_allowed=true))`, [teamId,user.id]);
    if (!rows.length) throw new ForbiddenException('Workspace billing permission required');
  }

  @Get('billing-permissions')
  async getBillingPermissions(@CurrentUser() user: any) {
    const teamId = await this.instanceAccount(user);
    const owner = await this.db.query('SELECT 1 FROM teams WHERE id=$1 AND owner_id=$2', [teamId,user.id]);
    const canManage = owner.rows.length > 0;
    const admins = canManage ? (await this.db.query(`SELECT m.user_id AS "userId", u.name, u.email,
      m.workspace_billing_allowed AS allowed FROM team_members m JOIN users u ON u.id=m.user_id
      WHERE m.team_id=$1 AND lower(m.role::text)='admin' AND lower(m.status::text)='active'
      ORDER BY u.email`, [teamId])).rows : [];
    return { teamId, canManage, admins };
  }

  @Put('billing-permissions/:userId')
  async setBillingPermission(@CurrentUser() user: any, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: { allowed: boolean }) {
    const teamId = await this.instanceAccount(user);
    if (typeof body?.allowed !== 'boolean') throw new BadRequestException('allowed must be boolean');
    const result = await this.db.query(`UPDATE team_members m SET workspace_billing_allowed=$3 FROM teams t
      WHERE t.id=$1 AND t.owner_id=$2 AND m.team_id=t.id AND m.user_id=$4
      AND lower(m.role::text)='admin' AND lower(m.status::text)='active' RETURNING m.user_id`, [teamId,user.id,body.allowed,userId]);
    if (!result.rows.length) throw new ForbiddenException('Account owner and active administrator required');
    return { userId, allowed: body.allowed };
  }

  private async getActiveCrmSubscription(teamId: string) {
    const { rows } = await this.db.query(
      `SELECT id, team_id AS "teamId", plan_id AS "planId", status, provider
         FROM subscriptions
        WHERE team_id = $1
          AND LOWER(status::text) IN ('active', 'trialing')
        ORDER BY CASE WHEN LOWER(status::text) = 'active' THEN 0 ELSE 1 END,
                 updated_at DESC, created_at DESC
        LIMIT 1`,
      [teamId],
    );
    return rows[0] || null;
  }

  @Get('catalog')
  @ApiOperation({ summary: 'List Workspaces available for the CRM plan' })
  async getCatalog() {
    return {
      includedWithPlan: true,
      additionalWorkspaceMonthlyPrice: 67,
      provider: 'ecuador_bank',
      available: false,
      workspaces: WORKSPACE_CATALOG.filter((w) => !['lead-generator', 'marketing', 'projects'].includes(w.id)).map((w) => ({
        id: w.id,
        name: w.name,
        route: w.route,
      })),
    };
  }

  @Get('entitlements')
  @ApiOperation({ summary: "The current team's Workspace entitlements" })
  async getEntitlements(@CurrentUser() user: any) {
    const teamId = await this.entitlements.resolveTeamId(user);
    const [rows, activeWorkspaceIds, includedWorkspaceCredits] = await Promise.all([
      this.entitlements.listForTeam(teamId),
      this.entitlements.listActiveWorkspaceIds(teamId),
      this.entitlements.availableIncludedCredits(teamId),
    ]);
    return { entitlements: rows, activeWorkspaceIds, includedWorkspaceCredits };
  }

  @Get('access')
  @ApiOperation({
    summary: 'Per-workspace lock + entitlement state for the current team',
  })
  async getAccess(@CurrentUser() user: any) {
    const isSupport = [user?.role, user?.internalRole].some(role => ['super_admin', 'super-admin'].includes(String(role || '').toLowerCase()));
    if (isSupport) return { workspaces: WORKSPACE_CATALOG.map(w => ({ id: w.id, name: w.name, route: w.route, locked: isWorkspaceLocked(w.id), entitled: true, accessible: true, workspaceInstanceId: null })) };
    const teamId = await this.entitlements.resolveTeamId(user);
    const instances = await this.entitlements.listActiveWorkspaceInstances(teamId);
    const instanceByWorkspace = new Map(
      instances.map((row) => [row.workspace_id, row]),
    );

    return {
      workspaces: WORKSPACE_CATALOG.map((w) => {
        const locked = isWorkspaceLocked(w.id);
        const instance = instanceByWorkspace.get(w.id);
        // Platform super-admins are support users and can open every workspace
        // without creating a customer entitlement or triggering billing. Returning
        // entitled=true also makes the sidebar badge read ACTIVE for super-admin.
        const entitled = !!instance || isSupport;
        return {
          id: w.id,
          name: w.name,
          route: w.route,
          locked,
          entitled,
          accessible: !locked || entitled || isSupport,
          workspaceInstanceId: instance?.id || null,
          planSubscriptionId: instance?.plan_subscription_id || null,
          planId: instance?.plan_id || null,
          source: instance?.source || null,
        };
      }),
    };
  }

  // Instance selection is account-scoped and never invokes billing.
  private async instanceAccount(user: any): Promise<string> {
    const teamId = await this.entitlements.resolveTeamId(user);
    if (!teamId || !user?.id) throw new ForbiddenException('Account required');
    const { rows } = await this.db.query(
      `SELECT 1 FROM teams t WHERE t.id = $1 AND (t.owner_id = $2 OR EXISTS (
        SELECT 1 FROM team_members m WHERE m.team_id = t.id AND m.user_id = $2
        AND LOWER(COALESCE(m.status::text, '')) = 'active'))`, [teamId, user.id]);
    if (!rows.length) throw new ForbiddenException('Account membership required');
    return teamId;
  }

  @Get('instances')
  async getInstances(@CurrentUser() user: any) {
    const teamId = await this.instanceAccount(user);
    const { rows } = await this.db.query(
      `SELECT e.id, e.workspace_id, e.team_id, e.source, e.created_at,
              (s.workspace_instance_id = e.id) AS selected
       FROM workspace_entitlements e JOIN teams t ON t.id = e.team_id
       LEFT JOIN workspace_instance_selection s ON s.team_id = e.team_id AND s.user_id = $2
       WHERE e.team_id = $1 AND e.status = 'active' AND NOT EXISTS (SELECT 1 FROM workspace_recurring_contracts rc WHERE rc.team_id=e.team_id AND rc.workspace_instance_id=e.id AND (rc.status NOT IN ('active','past_due') OR rc.next_billing_at IS NULL OR rc.next_billing_at<=now()))
       AND (t.owner_id = $2 OR (EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id=e.team_id AND tm.user_id=$2 AND lower(tm.status::text)='active') AND EXISTS (
         SELECT 1 FROM workspace_instance_members m WHERE m.workspace_instance_id = e.id
         AND m.team_id = e.team_id AND m.user_id = $2)))
       ORDER BY e.created_at, e.id`, [teamId, user.id]);
    return { accountId: teamId, instances: rows.flatMap(row => {
      const w = getWorkspace(row.workspace_id);
      return w ? [{ id: w.id, name: w.name, route: w.route, workspaceInstanceId: row.id,
        accountId: row.team_id, source: row.source, createdAt: row.created_at, selected: !!row.selected }] : [];
    }) };
  }

  @Post('instances/:id/select')
  async selectInstance(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string) {
    const teamId = await this.instanceAccount(user);
    const { rows } = await this.db.query(
      `INSERT INTO workspace_instance_selection (team_id, user_id, workspace_instance_id)
       SELECT e.team_id, $2, e.id FROM workspace_entitlements e JOIN teams t ON t.id = e.team_id
       WHERE e.id = $3 AND e.team_id = $1 AND e.status = 'active' AND NOT EXISTS (SELECT 1 FROM workspace_recurring_contracts rc WHERE rc.team_id=e.team_id AND rc.workspace_instance_id=e.id AND (rc.status NOT IN ('active','past_due') OR rc.next_billing_at IS NULL OR rc.next_billing_at<=now()))
       AND (t.owner_id = $2 OR (EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id=e.team_id AND tm.user_id=$2 AND lower(tm.status::text)='active') AND EXISTS (
         SELECT 1 FROM workspace_instance_members m WHERE m.workspace_instance_id = e.id
         AND m.team_id = e.team_id AND m.user_id = $2)))
       ON CONFLICT (team_id, user_id) DO UPDATE SET workspace_instance_id = EXCLUDED.workspace_instance_id,
       updated_at = NOW() RETURNING workspace_instance_id`, [teamId, user.id, id]);
    if (!rows.length) throw new ForbiddenException('Workspace access denied');
    return { accountId: teamId, workspaceInstanceId: id };
  }

  // Only the actual account owner can manage instance membership.
  private async assertInstanceOwner(user: any, id: string): Promise<string> {
    const teamId = await this.instanceAccount(user);
    const { rows } = await this.db.query(`SELECT 1 FROM workspace_entitlements e
      JOIN teams t ON t.id = e.team_id WHERE e.id = $1 AND e.team_id = $2
      AND t.owner_id = $3 AND e.status = 'active'`, [id, teamId, user.id]);
    if (!rows.length) throw new ForbiddenException('Workspace owner required');
    return teamId;
  }

  // Instance settings are isolated from legacy account-wide settings.
  @Get('instances/:id/settings')
  async getInstanceSettings(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string) {
    const teamId = await this.instanceAccount(user);
    const { rows } = await this.db.query(`SELECT COALESCE(s.settings, '{}'::jsonb) AS settings,
      s.updated_at AS "updatedAt" FROM workspace_entitlements e JOIN teams t ON t.id = e.team_id
      LEFT JOIN workspace_instance_settings s ON s.team_id = e.team_id AND s.workspace_instance_id = e.id
      WHERE e.team_id = $1 AND e.id = $2 AND e.status = 'active'
      AND (t.owner_id = $3 OR (EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id
        AND tm.user_id = $3 AND LOWER(tm.status::text) = 'active') AND EXISTS (
        SELECT 1 FROM workspace_instance_members m WHERE m.team_id = e.team_id
        AND m.workspace_instance_id = e.id AND m.user_id = $3)))`, [teamId, id, user.id]);
    if (!rows.length) throw new ForbiddenException('Workspace access denied');
    return { workspaceInstanceId: id, ...rows[0] };
  }

  @Put('instances/:id/settings')
  async putInstanceSettings(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { settings: Record<string, unknown> }) {
    const teamId = await this.assertInstanceOwner(user, id);
    const settings = body?.settings;
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
      throw new BadRequestException('Settings must be a JSON object');
    }
    const json = JSON.stringify(settings);
    if (Buffer.byteLength(json, 'utf8') > 32768) throw new BadRequestException('Settings exceed 32 KB');
    const { rows } = await this.db.query(`INSERT INTO workspace_instance_settings (team_id, workspace_instance_id, settings)
      SELECT e.team_id, e.id, $4::jsonb FROM workspace_entitlements e JOIN teams t ON t.id = e.team_id
      WHERE e.team_id = $1 AND e.id = $2 AND t.owner_id = $3 AND e.status = 'active'
      ON CONFLICT (team_id, workspace_instance_id) DO UPDATE SET settings = EXCLUDED.settings, updated_at = NOW()
      RETURNING settings, updated_at AS "updatedAt"`, [teamId, id, user.id, json]);
    if (!rows.length) throw new ForbiddenException('Workspace owner required');
    return { workspaceInstanceId: id, ...rows[0] };
  }

  // Read-only diagnostic: never infer ownership or enable purchasing from counts.
  @Get('isolation-audit')
  async isolationAudit(@CurrentUser() user: any) {
    const teamId = await this.instanceAccount(user);
    const owner = await this.db.query('SELECT 1 FROM teams WHERE id = $1 AND owner_id = $2', [teamId, user.id]);
    if (!owner.rows.length) throw new ForbiddenException('Account owner required');
    const tables = ['contacts', 'leads', 'deals', 'contact_activities', 'ai_activity', 'lead_tasks', 'events', 'properties', 'real_estate_showings', 'real_estate_offers', 'real_estate_transactions', 'business_categories', 'business_products', 'business_services', 'business_price_lists', 'business_price_list_items', 'business_estimates', 'business_estimate_items', 'business_invoices', 'business_invoice_items', 'business_invoice_payments', 'business_expenses', 'business_follow_ups', 'business_work_items', 'business_companies', 'business_customer_groups', 'business_segments', 'business_activity', 'business_settings'] ;
    const counts = await Promise.all(tables.map(async table => {
      const { rows } = await this.db.query(`SELECT count(*)::text AS total,
        count(*) FILTER (WHERE r.workspace_instance_id IS NULL)::text AS unscoped,
        count(*) FILTER (WHERE r.workspace_instance_id IS NOT NULL AND e.id IS NULL)::text AS invalidScope
        FROM ${table} r LEFT JOIN workspace_entitlements e ON e.team_id=r.team_id AND e.id=r.workspace_instance_id WHERE r.team_id = $1`, [teamId]);
      return { table, ...rows[0] };
    }));
    return { accountId: teamId, counts, purchaseEnabled: false, isolationVerified: false, blockers: ['Legacy CRM guards', 'Workspace-specific module isolation', 'Provider recurring billing integration'] };
  }

  @Get('instances/:id/members')
  async listInstanceMembers(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string) {
    const teamId = await this.assertInstanceOwner(user, id);
    const { rows } = await this.db.query(`SELECT m.user_id AS "userId", u.name, u.email,
      EXISTS (SELECT 1 FROM workspace_instance_members w WHERE w.team_id = m.team_id
        AND w.workspace_instance_id = $2 AND w.user_id = m.user_id) AS granted
      FROM team_members m JOIN users u ON u.id = m.user_id JOIN teams t ON t.id = m.team_id
      JOIN workspace_entitlements e ON e.team_id = t.id AND e.id = $2
      WHERE m.team_id = $1 AND t.owner_id = $3 AND e.status = 'active'
        AND m.user_id <> t.owner_id AND LOWER(m.status::text) = 'active'
      ORDER BY m.user_id`, [teamId, id, user.id]);
    return { workspaceInstanceId: id, ownerId: user.id, members: rows };
  }

  @Post('instances/:id/members/:userId')
  async grantInstanceMember(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) memberId: string) {
    const teamId = await this.assertInstanceOwner(user, id);
    const { rows } = await this.db.query(`INSERT INTO workspace_instance_members (team_id, workspace_instance_id, user_id)
      SELECT e.team_id, e.id, m.user_id FROM workspace_entitlements e JOIN team_members m ON m.team_id = e.team_id
      JOIN teams t ON t.id = e.team_id WHERE e.id = $1 AND e.team_id = $2 AND m.user_id = $3
      AND LOWER(m.status::text) = 'active' AND e.status = 'active' AND t.owner_id = $4
      ON CONFLICT (team_id, workspace_instance_id, user_id) DO UPDATE SET user_id = EXCLUDED.user_id RETURNING user_id`,
      [id, teamId, memberId, user.id]);
    if (!rows.length) throw new ForbiddenException('Active account member required');
    return { success: true };
  }

  @Delete('instances/:id/members/:userId')
  async revokeInstanceMember(@CurrentUser() user: any, @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) memberId: string) {
    const teamId = await this.assertInstanceOwner(user, id);
    await this.db.transaction(async client => {
      await client.query(`DELETE FROM workspace_instance_members WHERE team_id = $1 AND workspace_instance_id = $2 AND user_id = $3`, [teamId, id, memberId]);
      await client.query(`DELETE FROM workspace_instance_selection WHERE team_id = $1 AND workspace_instance_id = $2 AND user_id = $3`, [teamId, id, memberId]);
    });
    return { success: true };
  }

  // Admin-only pre-lock review: which accounts are actively using a workspace (so
  // the client can handle the few dev-period accounts before a lock is enabled).
  // Only Insurance has a real backend today, so usage there means "has insurance
  // records"; the other workspaces are demo UI with no stored data.
  @Get('usage-report')
  @ApiOperation({ summary: 'Platform support: accounts with workspace activity (pre-lock review)' })
  async usageReport(@CurrentUser() user: any) {
    // This report aggregates EVERY tenant's usage (team names + record counts), so
    // it is platform-support only. 'owner'/'admin' are per-account roles (any
    // signup can be an owner) and must never see cross-tenant data.
    if (String(user?.role || '').toLowerCase() !== 'super_admin') {
      throw new ForbiddenException('Platform support only');
    }

    // Teams with any insurance data, with a name and the row counts + an active
    // entitlement flag so the reviewer can see who would be locked out. Guarded so
    // a not-yet-created table in some environment returns an empty report, not 500.
    let rows: any[] = [];
    try {
      const res = await this.db.query(
        `WITH usage AS (
           SELECT team_id, COUNT(*)::int AS n FROM insurance_policies GROUP BY team_id
           UNION ALL SELECT team_id, COUNT(*)::int FROM insurance_claims GROUP BY team_id
           UNION ALL SELECT team_id, COUNT(*)::int FROM insurance_quotes GROUP BY team_id
         )
         SELECT u.team_id AS "teamId",
                t.name AS "teamName",
                SUM(u.n)::int AS "recordCount",
                EXISTS (
                  SELECT 1 FROM workspace_entitlements we
                   WHERE we.team_id = u.team_id
                     AND we.workspace_id = 'insurance'
                     AND we.status = 'active'
                ) AS "hasEntitlement"
           FROM usage u
           LEFT JOIN teams t ON t.id = u.team_id
          GROUP BY u.team_id, t.name
          ORDER BY "recordCount" DESC`,
      );
      rows = res.rows;
    } catch {
      rows = [];
    }

    return {
      workspace: 'insurance',
      lockedWorkspaces: getLockedWorkspaceIds(),
      accountsUsingInsurance: rows,
      note:
        'Accounts here have Insurance data. Any without an active entitlement would lose access when the Insurance lock is enabled.',
    };
  }

  // One-time LEGACY WORKSPACE ACCESS CLEANUP (platform support only).
  //
  // Every paid Workspace is now LOCKED by default and access is enforced server-side
  // by WorkspaceLockGuard, so any account WITHOUT a verified active entitlement is
  // already locked out at the data layer — no per-account reset is needed for that.
  // This endpoint (a) reports the exact numbers, and (b) revokes any ACTIVE
  // entitlement row that is improper. Plan-linked rows are valid even though they do
  // not have a Paddle workspace subscription; they are linked to the customer's base
  // CRM subscription through plan_subscription_id. CRM data/accounts are untouched.
  @Post('legacy-audit')
  @ApiOperation({ summary: 'Platform support: one-time legacy Workspace access lockdown + report' })
  async legacyAudit(@CurrentUser() user: any) {
    if (String(user?.role || '').toLowerCase() !== 'super_admin') {
      throw new ForbiddenException('Platform support only');
    }

    // Guarantee the entitlements table exists before we query it.
    await this.entitlements
      .listActiveWorkspaceIds('00000000-0000-0000-0000-000000000000')
      .catch(() => []);

    const validIds = WORKSPACE_CATALOG.map((w) => w.id);

    const [teamsRes, beforeRes, byWsRes] = await Promise.all([
      this.db.query(`SELECT COUNT(*)::int AS n FROM teams`),
      this.db.query(
        `SELECT COUNT(*)::int AS rows, COUNT(DISTINCT team_id)::int AS teams
           FROM workspace_entitlements WHERE status = 'active'`,
      ),
      this.db.query(
        `SELECT workspace_id AS "workspaceId", COUNT(*)::int AS n
           FROM workspace_entitlements WHERE status = 'active'
          GROUP BY workspace_id ORDER BY n DESC`,
      ),
    ]);

    // Revoke improper active grants: unknown workspace id, or no real subscription.
    const revokedRes = await this.db.query(
      `UPDATE workspace_entitlements
          SET status = 'canceled', revoked_at = NOW(), updated_at = NOW()
        WHERE status = 'active'
          AND (
            workspace_id <> ALL($1::text[])
            OR (
              COALESCE(source, 'paddle') = 'paddle'
              AND (paddle_subscription_id IS NULL OR btrim(paddle_subscription_id) = '')
            )
            OR (
              source = 'plan_included'
              AND plan_subscription_id IS NULL
            )
          )
        RETURNING id, team_id AS "teamId", workspace_id AS "workspaceId"`,
      [validIds],
    );

    const afterRes = await this.db.query(
      `SELECT COUNT(*)::int AS rows, COUNT(DISTINCT team_id)::int AS teams
         FROM workspace_entitlements WHERE status = 'active'`,
    );

    const totalTeams = teamsRes.rows[0]?.n || 0;
    const teamsKeepingAccess = afterRes.rows[0]?.teams || 0;

    return {
      enforcement: 'Workspaces are locked by default; customer access requires an active entitlement linked to the CRM plan (or a preserved legacy paid entitlement).',
      lockedWorkspaces: getLockedWorkspaceIds(),
      totals: {
        totalTeams,
        // Every team without a verified entitlement is now locked out of every paid
        // workspace by the server-side guard.
        teamsLockedOut: Math.max(0, totalTeams - teamsKeepingAccess),
        teamsKeepingWorkspaceAccess: teamsKeepingAccess,
      },
      entitlements: {
        activeBefore: beforeRes.rows[0]?.rows || 0,
        activeAfter: afterRes.rows[0]?.rows || 0,
        byWorkspace: byWsRes.rows,
      },
      revoked: {
        count: revokedRes.rowCount || 0,
        rows: revokedRes.rows,
      },
      note:
        'Revoked entries were improper grants only. Valid plan-linked Workspace instances and existing CRM/customer data were preserved.',
    };
  }

  @Post(':workspaceId/activate')
  @ApiOperation({ summary: 'Platform support: open a Workspace without customer billing' })
  async activate(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser() user: any,
  ) {
    if (String(user?.role || '').toLowerCase() !== 'super_admin') {
      throw new ForbiddenException(
        'Customer workspaces must be unlocked through the workspace purchase flow.',
      );
    }
    const workspace = getWorkspace(workspaceId);
    if (!workspace) throw new BadRequestException(`Unknown workspace: ${workspaceId}`);
    return {
      success: true,
      activated: true,
      alreadyEntitled: true,
      supportAccess: true,
      workspaceId: workspace.id,
      route: workspace.route,
      paymentRequired: false,
    };
  }

  private assertWorkspaceInstancePurchaseReady(): void {
    throw new ForbiddenException({ code: 'workspace_isolation_pending', message: 'Adding new workspaces is temporarily unavailable while workspace data isolation is being completed.' });
  }

  @Post(':workspaceId/purchase')
  @ApiOperation({ summary: 'Start or complete the paid Workspace add-on flow' })
  async purchase(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser() user: any,
  ) {
    const workspace = getWorkspace(workspaceId);
    if (!workspace || ['lead-generator', 'marketing', 'projects'].includes(workspace.id)) throw new BadRequestException(`Unavailable workspace: ${workspaceId}`);

    // Platform support never pays and never creates customer billing records.
    if (String(user?.role || '').toLowerCase() === 'super_admin') {
      return {
        success: true,
        alreadyEntitled: true,
        supportAccess: true,
        workspaceId: workspace.id,
        route: workspace.route,
        paymentRequired: false,
      };
    }

    const teamId = await this.entitlements.resolveTeamId(user);
    if (!teamId) {
      throw new BadRequestException('A CRM team/account is required to add a workspace.');
    }
    await this.assertWorkspaceBillingAdmin(user, teamId);

    // Workspace add-ons are only available to a customer with an active/trialing
    // base CRM subscription. This preserves the paid-account flow.
    const activeSubscription = await this.getActiveCrmSubscription(teamId);
    if (!activeSubscription) {
      throw new BadRequestException(
        'An active CRM plan is required before a workspace add-on can be purchased.',
      );
    }

    if (await this.entitlements.hasActiveEntitlement(teamId, workspace.id)) {
      return {
        success: true,
        alreadyEntitled: true,
        workspaceId: workspace.id,
        route: workspace.route,
        paymentRequired: false,
      };
    }

    this.assertWorkspaceInstancePurchaseReady();

    // No payment may be initiated until instance isolation is verified.
    throw new ForbiddenException('Bank transfer workspace checkout is not available yet.');
  }

  // Drafts are not payment requests. No bank details or activation are exposed
  // until isolation and the initial amount (including tax) are approved.
  @Post(':workspaceId/bank-draft/:requestKey')
  async createBankDraft(@Param('workspaceId') workspaceId: string, @Param('requestKey', ParseUUIDPipe) requestKey: string, @CurrentUser() user: any, @Body() body: { quoteId?: string }) {
    const workspace = getWorkspace(workspaceId);
    if (!workspace || ['lead-generator', 'marketing', 'projects'].includes(workspace.id)) throw new BadRequestException('Unavailable workspace');
    const teamId = await this.entitlements.resolveTeamId(user);
    if (!teamId || !user?.id || String(user.role || '').toLowerCase()==='super_admin') throw new ForbiddenException('Customer account required');
    if (!body?.quoteId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.quoteId)) throw new BadRequestException('Valid quote ID required');
    return this.db.transaction(async client => {
      const access = await client.query(`SELECT t.id FROM teams t WHERE t.id=$1 AND (t.owner_id=$2 OR EXISTS (
        SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=$2 AND lower(m.status::text)='active'
        AND lower(m.role::text)='admin' AND m.workspace_billing_allowed=true)) FOR UPDATE`, [teamId,user.id]);
      if (!access.rows.length) throw new ForbiddenException('Workspace billing permission required');
      const prior = await client.query('SELECT id,workspace_type,status,monthly_cents,currency,requested_by,billing_quote_id FROM workspace_bank_orders WHERE team_id=$1 AND request_key=$2', [teamId,requestKey]);
      if (prior.rows.length) {
        const row = prior.rows[0];
        if (row.requested_by!==user.id || row.workspace_type!==workspace.id || row.billing_quote_id!==body.quoteId) throw new BadRequestException('Request key already used');
        return {id:row.id,workspace_type:row.workspace_type,status:row.status,monthly_cents:row.monthly_cents,currency:row.currency,paymentEnabled:false};
      }
      const quote = await client.query(`SELECT q.id FROM workspace_billing_quotes q JOIN subscriptions s ON s.id=q.subscription_id AND s.team_id=q.team_id
        WHERE q.id=$1 AND q.team_id=$2 AND q.requested_by=$3 AND q.workspace_type=$4 AND q.provider='ecuador_bank'
        AND q.status='unavailable' AND q.expires_at>now() AND s.provider='ecuador_bank' AND s.status='active' AND s.current_period_end>now() FOR UPDATE OF q`, [body.quoteId,teamId,user.id,workspace.id]);
      if (!quote.rows.length) throw new BadRequestException('Valid bank quote and active subscription required');
      const existing = await client.query("SELECT id FROM workspace_bank_orders WHERE team_id=$1 AND workspace_type=$2 AND status IN ('draft','awaiting_transfer','pending_review','paid_pending_setup')", [teamId,workspace.id]);
      if (existing.rows.length) throw new BadRequestException('A workspace order is already pending');
      const inserted = await client.query('INSERT INTO workspace_bank_orders(team_id,requested_by,workspace_type,request_key,billing_quote_id) VALUES($1,$2,$3,$4,$5) RETURNING id,workspace_type,status,monthly_cents,currency', [teamId,user.id,workspace.id,requestKey,body.quoteId]);
      return {...inserted.rows[0],paymentEnabled:false};
    });
  }

  // Read-only preparation endpoint. Existing provider contracts remain separate
  // until explicitly reconciled; never infer a paid contract from an entitlement.
  // Renewal preparation only: never issue bank instructions or extend access before review.
  @Post('recurring-billing/:contractId/renewal-draft')
  async prepareRenewal(@CurrentUser() user: any, @Param('contractId', ParseUUIDPipe) contractId: string) {
    const teamId = await this.instanceAccount(user);
    await this.assertWorkspaceBillingAdmin(user, teamId);
    return this.db.transaction(async client => {
      const contract = (await client.query(`SELECT c.* FROM workspace_recurring_contracts c
        JOIN workspace_entitlements e ON e.team_id=c.team_id AND e.id=c.workspace_instance_id
        WHERE c.id=$1 AND c.team_id=$2 AND c.provider='ecuador_bank' AND c.status IN ('active','past_due')
        AND e.source='bank_addon' FOR UPDATE OF c`, [contractId,teamId])).rows[0];
      if (!contract || !contract.next_billing_at) throw new BadRequestException('Renewable workspace contract required');
      const permission = await client.query(`SELECT 1 FROM teams t WHERE t.id=$1 AND (t.owner_id=$2 OR EXISTS (
        SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=$2 AND lower(m.status::text)='active'
        AND lower(m.role::text)='admin' AND m.workspace_billing_allowed=true))`,[teamId,user.id]);
      if (!permission.rows.length) throw new ForbiddenException('Workspace billing permission required');
      const cycle = (await client.query(`INSERT INTO workspace_recurring_cycles(contract_id,period_start,period_end,subtotal_cents,tax_cents,currency,status,provider)
        VALUES($1,$2::timestamptz,($2::timestamptz AT TIME ZONE 'UTC' + interval '1 month') AT TIME ZONE 'UTC',6700,1005,'USD','pending','ecuador_bank')
        ON CONFLICT(contract_id,period_start) DO NOTHING RETURNING *`,[contractId,contract.next_billing_at])).rows[0]
        || (await client.query(`SELECT * FROM workspace_recurring_cycles WHERE contract_id=$1 AND period_start=$2`,[contractId,contract.next_billing_at])).rows[0];
      if (!cycle || cycle.status!=='pending' || cycle.provider!=='ecuador_bank' || Number(cycle.subtotal_cents)!==6700 || Number(cycle.tax_cents)!==1005) throw new BadRequestException('Renewal cycle requires reconciliation');
      return {contractId,workspaceInstanceId:contract.workspace_instance_id,cycleId:cycle.id,periodStart:cycle.period_start,periodEnd:cycle.period_end,subtotalCents:6700,estimatedTaxCents:1005,currency:'USD',paymentEnabled:process.env.WORKSPACE_RENEWAL_CHECKOUT_ENABLED==='true'};
    });
  }

  @Get('recurring-billing/summary')
  async recurringBillingSummary(@CurrentUser() user: any) {
    const teamId = await this.entitlements.resolveTeamId(user);
    if (!teamId || !user?.id) throw new ForbiddenException('Account required');
    await this.assertWorkspaceBillingAdmin(user, teamId);
    const { rows } = await this.db.query(`SELECT c.id,c.workspace_type,c.workspace_instance_id,c.provider,c.status,
      c.monthly_cents,c.currency,c.billing_interval,c.current_period_start,c.next_billing_at,
      CASE WHEN c.status IN ('active','past_due') AND c.next_billing_at<=now() THEN 'past_due' ELSE c.status END AS effective_billing_status,
      (c.status IN ('active','past_due') AND c.next_billing_at<=now()) AS renewal_overdue,
      CASE WHEN e.status='active' AND NOT (NOT EXISTS (SELECT 1 FROM workspace_recurring_contracts rc WHERE rc.team_id=e.team_id AND rc.workspace_instance_id=e.id AND (rc.status NOT IN ('active','past_due') OR rc.next_billing_at IS NULL OR rc.next_billing_at<=now()))) THEN 'expired' ELSE e.status END AS effective_access_status,
      e.status AS access_status, b.id AS renewal_cycle_id, t.status AS renewal_transfer_status,
      CASE WHEN t.user_id=$2 THEN t.id ELSE NULL END AS renewal_transfer_id,
      (t.id IS NOT NULL AND t.user_id<>$2) AS renewal_managed_by_other
      FROM workspace_recurring_contracts c
      LEFT JOIN workspace_recurring_cycles b ON b.contract_id=c.id AND b.period_start=c.next_billing_at
      LEFT JOIN cortexa_ec_bank_transfers t ON t.id=b.bank_transfer_id
      LEFT JOIN workspace_entitlements e ON e.team_id=c.team_id AND e.id=c.workspace_instance_id
      WHERE c.team_id=$1 ORDER BY c.created_at DESC`, [teamId,user.id]);
    const billable = rows.filter(row => ['active','past_due'].includes(row.status));
    return { accountId:teamId, currency:'USD', billingInterval:'month', additionalWorkspaceMonthlyCents:6700,
      recurringContractCount:billable.length, recurringMonthlySubtotalCents:billable.reduce((sum,row)=>sum+Number(row.monthly_cents),0),
      items:rows, includesTax:false, includesLegacyContracts:false, checkoutEnabled:process.env.WORKSPACE_RENEWAL_CHECKOUT_ENABLED==='true', collectionEnabled:false };
  }

  @Get('bank-billing/summary')
  async bankBillingSummary(@CurrentUser() user: any) {
    const teamId = await this.entitlements.resolveTeamId(user);
    if (!teamId || !user?.id) throw new ForbiddenException('Account required');
    await this.assertWorkspaceBillingAdmin(user, teamId);
    const { rows } = await this.db.query(`SELECT o.workspace_instance_id,o.workspace_type,o.monthly_cents,o.currency,o.next_billing_at,e.status AS access_status
      FROM workspace_bank_orders o JOIN workspace_entitlements e ON e.team_id=o.team_id AND e.id=o.workspace_instance_id
      WHERE o.team_id=$1 AND o.status='active' ORDER BY o.activated_at`, [teamId]);
    const count = await this.db.query("SELECT count(*)::int AS count FROM workspace_entitlements e WHERE team_id=$1 AND status='active' AND NOT EXISTS (SELECT 1 FROM workspace_recurring_contracts rc WHERE rc.team_id=e.team_id AND rc.workspace_instance_id=e.id AND (rc.status NOT IN ('active','past_due') OR rc.next_billing_at IS NULL OR rc.next_billing_at<=now()))",[teamId]);
    return {accountId:teamId,currency:'USD',activeWorkspaceCount:Number(count.rows[0]?.count||0),paidWorkspaceCount:rows.length,workspaceMonthlySubtotalCents:rows.reduce((sum,row)=>sum+Number(row.monthly_cents),0),items:rows,includesTax:false,renewalCollection:'manual_bank_transfer'};
  }

  @Get('bank-drafts/list')
  async listBankDrafts(@CurrentUser() user: any) {
    const teamId = await this.entitlements.resolveTeamId(user);
    if (!teamId || !user?.id) throw new ForbiddenException('Account required');
    await this.assertWorkspaceBillingAdmin(user, teamId);
    const result = await this.db.query(`SELECT o.id,o.workspace_type,o.status,o.monthly_cents,o.currency,o.created_at,
      CASE WHEN o.requested_by=$2 THEN o.bank_transfer_id ELSE NULL END AS bank_transfer_id,
      (o.requested_by=$2) AS "canReadTransfer", false AS "paymentEnabled",o.workspace_instance_id,o.next_billing_at
      FROM workspace_bank_orders o JOIN teams t ON t.id=o.team_id WHERE o.team_id=$1 AND
      (t.owner_id=$2 OR EXISTS (SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=$2 AND lower(m.status::text)='active' AND lower(m.role::text)='admin' AND m.workspace_billing_allowed=true)) ORDER BY o.created_at DESC LIMIT 100`, [teamId,user.id]);
    return result.rows;
  }

  @Post('bank-drafts/:id/cancel')
  async cancelBankDraft(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    const teamId = await this.entitlements.resolveTeamId(user);
    if (!teamId || !user?.id) throw new ForbiddenException('Account required');
    const result = await this.db.query("UPDATE workspace_bank_orders o SET status='cancelled',updated_at=now() FROM teams t WHERE o.id=$1 AND o.team_id=$2 AND t.id=o.team_id AND t.owner_id=$3 AND o.status IN ('draft','cancelled') RETURNING o.id,o.status", [id,teamId,user.id]);
    if (!result.rows.length) throw new ForbiddenException('Draft unavailable');
    return result.rows[0];
  }

  @Post(':workspaceId/billing-quotes/:requestKey')
  async createBillingQuote(@Param('workspaceId') workspaceId: string, @Param('requestKey', ParseUUIDPipe) requestKey: string, @CurrentUser() user: any) {
    const workspace = getWorkspace(workspaceId);
    if (!workspace || ['lead-generator','marketing','projects'].includes(workspace.id)) throw new BadRequestException('Unavailable workspace');
    const teamId = await this.entitlements.resolveTeamId(user);
    if (!teamId || !user?.id || String(user.role || '').toLowerCase()==='super_admin') throw new ForbiddenException('Customer account required');
    return new WorkspaceBillingQuoteService(this.db).createUnavailable(teamId,user.id,workspace.id,requestKey);
  }

  @Get(':workspaceId/bank-quote')
  async bankQuote(@Param('workspaceId') workspaceId: string, @CurrentUser() user: any) {
    const workspace = getWorkspace(workspaceId);
    if (!workspace || ['lead-generator', 'marketing', 'projects'].includes(workspace.id)) {
      throw new BadRequestException('Unavailable workspace');
    }
    const teamId = await this.entitlements.resolveTeamId(user);
    if (!teamId || !user?.id) throw new ForbiddenException('Account required');
    await this.assertWorkspaceBillingAdmin(user, teamId);
    const subscription = await this.getActiveCrmSubscription(teamId);
    if (!subscription || subscription.provider !== 'ecuador_bank' || subscription.status !== 'active') throw new BadRequestException('Active bank-paid CRM plan required');
    return {
      workspaceId: workspace.id, workspaceName: workspace.name,
      provider: 'ecuador_bank',
      currency: 'USD', monthlyPrice: 67, billingInterval: 'month', monthlyPriceCents: 6700,
      unlimitedAiIncluded: true, requiresManualVerification: true,
      quoteStatus: 'bank_checkout_locked', quoteId: null, quoteExpiresAt: null,
      recurringSubtotalCents: 6700, initialSubtotalCents: null, prorationCents: null,
      estimatedFullMonthTaxCents: 1005, estimatedFullMonthTotalCents: 7705, taxCents: null, amountDueTodayCents: null, amountDueToday: null, nextBillingDate: null,
      canPurchase: false, providerConfirmed: false,
      reason: 'Bank transfer checkout is locked until workspace isolation and billing approval are ready.',
    };
  }
}
