import { ProductBillingService } from '../platform/product-billing.service';
import { ModuleRef } from '@nestjs/core';
import { MarketplacePlansService } from '../platform/marketplace-plans.service';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { NuveiService } from './nuvei.service';

// Money-moving admin actions (refund, payment links) are for real platform
// admins only — never a customer "owner" account.
const TRUE_ADMIN_ROLES = ['admin', 'super_admin', 'developer'];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function clientIp(req: any): string {
  const fwd = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return (
    fwd ||
    req?.headers?.['cf-connecting-ip'] ||
    req?.headers?.['x-real-ip'] ||
    req?.ip ||
    req?.socket?.remoteAddress ||
    ''
  );
}

function requireUuid(value: any, what = 'id'): string {
  const v = String(value || '').trim();
  if (!UUID_RE.test(v)) throw new BadRequestException(`A valid ${what} is required.`);
  return v;
}

@Controller('nuvei')
export class NuveiController {
  private readonly logger = new Logger(NuveiController.name);

  constructor(private readonly nuvei: NuveiService, private readonly moduleRef: ModuleRef) {}

  // Public config for the checkout page (environment + CLIENT app code + plans).
  @Get('config')
  config() {
    return this.nuvei.publicConfig();
  }

  // Current user's Nuvei subscription snapshot (checkout polling, account page).
  @Get('subscription')
  @UseGuards(JwtAuthGuard)
  async subscription(@CurrentUser() user: any, @Query('product') product?: string) {
    return this.nuvei.getUserSubscription(user?.id, product);
  }

  // Audit view: card (last4), every transaction with transaction_ID +
  // authorization_code, and the confirmation-email log. Owners: own sub only.
  @Get('subscription/:id/details')
  @UseGuards(JwtAuthGuard)
  async subscriptionDetails(@CurrentUser() user: any, @Param('id') id: string) {
    return this.nuvei.subscriptionDetails(
      requireUuid(id, 'subscription id'),
      user?.id,
      this.isTrueAdmin(user),
    );
  }

  // STAGING-ONLY test hook: simulate the 14-day trial ending and run the
  // recurring sweep now. Refused when NUVEI_ENVIRONMENT is production.
  @Post('subscription/:id/simulate-trial-end')
  @UseGuards(JwtAuthGuard)
  async simulateTrialEnd(@CurrentUser() user: any, @Param('id') id: string) {
    return this.nuvei.simulateTrialEnd(
      requireUuid(id, 'subscription id'),
      user?.id,
      this.isTrueAdmin(user),
    );
  }

  private isTrueAdmin(user: any): boolean {
    return TRUE_ADMIN_ROLES.includes(String(user?.role || '').toLowerCase());
  }

  /**
   * Server-side Add Card. Tokenizes a card and stores the encrypted token.
   * Used by QA with the staging test cards; in the live browser flow the card is
   * tokenized client-side and only the token id reaches `activate`.
   */
  @Post('card')
  @UseGuards(JwtAuthGuard)
  async addCard(@CurrentUser() user: any, @Body() body: any) {
    return this.nuvei.addCard({
      userId: user?.id,
      number: String(body?.number || ''),
      holderName: String(body?.holderName || body?.holder_name || ''),
      expiryMonth: Number(body?.expiryMonth || body?.expiry_month),
      expiryYear: Number(body?.expiryYear || body?.expiry_year),
      cvc: String(body?.cvc || ''),
      type: body?.type,
    });
  }

  /**
   * Store a token from the Paymentez browser SDK (the PCI-safe primary path).
   * The card is entered in Nuvei's iframe; only the token id arrives here.
   */
  @Post('save-token')
  @UseGuards(JwtAuthGuard)
  async saveToken(@CurrentUser() user: any, @Body() body: any) {
    return this.nuvei.saveClientToken({
      userId: user?.id,
      token: String(body?.token || ''),
      bin: body?.bin,
      last4: body?.last4 || body?.number,
      brand: body?.brand || body?.type,
      holderName: body?.holderName || body?.holder_name,
      expiryMonth: body?.expiryMonth || body?.expiry_month,
      expiryYear: body?.expiryYear || body?.expiry_year,
      status: body?.status,
      transactionReference: body?.transactionReference || body?.transaction_reference,
    });
  }

  // The user's saved cards (never the token itself). Lets the checkout reuse
  // a card Nuvei reports as "already added" for this user.
  @Get('cards')
  @UseGuards(JwtAuthGuard)
  async cards(@CurrentUser() user: any) {
    return this.nuvei.listSavedCards(user?.id);
  }

  // Begin a subscription: charge activation (3DS) on the stored card, start the
  // trial, and provision the plan on approval.
  @Post('activate')
  @UseGuards(JwtAuthGuard)
  async activate(@CurrentUser() user: any, @Body() body: any, @Req() req: any) {
    return this.nuvei.startActivation({
      userId: user?.id,
      planKey: String(body?.planKey || body?.plan || ''),
      billingCycle: String(body?.billingCycle || 'monthly'),
      cardId: String(body?.cardId || ''),
      consentIp: clientIp(req),
      browserInfo: body?.browserInfo,
      termUrl: body?.termUrl,
      testScenario: body?.testScenario,
      gaClientId: body?.gaClientId,
      taboolaClickId: body?.taboolaClickId,
    });
  }

  // 3DS "method" step done in the browser (hidden iframe rendered ~5s):
  // continue the authentication and get either a challenge or the outcome.
  @Post('3ds/continue')
  @UseGuards(JwtAuthGuard)
  async threeDsContinue(@CurrentUser() user: any, @Body() body: any) {
    return this.nuvei.threeDsContinue(
      requireUuid(body?.subscriptionId, 'subscription id'),
      user?.id,
    );
  }

  /**
   * 3DS term_url: the bank's ACS posts the challenge result (CRes) here through
   * the customer's browser (form POST; some ACS implementations GET). We hand
   * the CRes to Nuvei, finalize the activation from the transaction's real
   * status, and send the browser back to the checkout page, which polls.
   * Public by design; it can only ever redirect to our own checkout.
   */
  @Post('3ds/return/:id')
  async threeDsReturnPost(
    @Param('id') id: string,
    @Body() body: any,
    @Query() query: any,
    @Res() res: any,
  ) {
    return this.threeDsReturn(id, { ...(query || {}), ...(body || {}) }, res);
  }

  @Get('3ds/return/:id')
  async threeDsReturnGet(@Param('id') id: string, @Query() query: any, @Res() res: any) {
    return this.threeDsReturn(id, query || {}, res);
  }

  private async threeDsReturn(id: string, form: any, res: any) {
    let redirect = 'https://www.cortexaaicrm.com/checkout?plan=solo&threeds=return';
    try {
      const out = await this.nuvei.threeDsReturn(requireUuid(id, 'subscription id'), form);
      redirect = out.redirect || redirect;
    } catch (err: any) {
      // Never strand the customer on a blank page: the checkout will poll and
      // show the real outcome.
    }
    res.redirect(302, redirect);
  }

  // Replace the billed card (own subscription; admins any). A past_due or
  // suspended subscription is retried immediately with the new card.
  @Post('subscription/:id/card')
  @UseGuards(JwtAuthGuard)
  async updateCard(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) {
    return this.nuvei.updateCard(
      requireUuid(id, 'subscription id'),
      user?.id,
      requireUuid(body?.cardId, 'card id'),
      this.isTrueAdmin(user),
    );
  }

  // Nuvei's MANDATORY verification step (one-time password / authorization
  // code / amount) for cards whose issuer asks for it, Diners group included.
  @Post('subscription/:id/verify')
  @UseGuards(JwtAuthGuard)
  async verifyPayment(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) {
    return this.nuvei.verifyPayment({
      subscriptionId: requireUuid(id, 'subscription id'),
      userId: user?.id,
      isAdmin: this.isTrueAdmin(user),
      type: String(body?.type || 'BY_OTP'),
      value: String(body?.value || body?.code || ''),
    });
  }

  // Forget a stored card (Nuvei Delete Card + the local record).
  @Delete('cards/:id')
  @UseGuards(JwtAuthGuard)
  async deleteCard(@CurrentUser() user: any, @Param('id') id: string) {
    return this.nuvei.deleteSavedCard(requireUuid(id, 'card id'), user?.id);
  }

  // Nuvei hosted Checkout for a ONE-TIME payment: returns the checkout URL.
  @Post('checkout-reference')
  @UseGuards(JwtAuthGuard)
  async checkoutReference(@CurrentUser() user: any, @Body() body: any) {
    return this.nuvei.createCheckoutReference({
      userId: user?.id,
      amount: Number(body?.amount),
      description: String(body?.description || 'Cortexa payment'),
      locale: body?.locale,
    });
  }

  // Cancel the user's own subscription (access continues until the paid
  // period ends unless `immediately` is true).
  @Post('cancel')
  @UseGuards(JwtAuthGuard)
  async cancel(@CurrentUser() user: any, @Body() body: any) {
    return this.nuvei.cancel(
      requireUuid(body?.subscriptionId, 'subscription id'),
      user?.id,
      body?.immediately === true,
    );
  }

  // ---- Workspace add-ons ($97/month per additional Workspace) ----------

  /**
   * Buy an additional Workspace on the purchasing user's own saved card (3DS,
   * like the plan activation). `quote: true` only validates and answers the
   * price + card that would be charged; nothing is charged. The Workspace is
   * unlocked only after Nuvei confirms the payment.
   */
  @Post('workspace-addons')
  @UseGuards(JwtAuthGuard)
  async startWorkspaceAddon(@CurrentUser() user: any, @Body() body: any, @Req() req: any) {
    return this.nuvei.startWorkspaceAddon({
      user,
      workspaceId: String(body?.workspaceId || ''),
      cardId: body?.cardId ? String(body.cardId) : undefined,
      quote: body?.quote === true,
      browserInfo: body?.browserInfo,
      termUrl: body?.termUrl,
      consentIp: clientIp(req),
      testScenario: body?.testScenario,
    });
  }

  // The account's Workspace add-ons (Billing page).
  @Get('workspace-addons')
  @UseGuards(JwtAuthGuard)
  async workspaceAddons(@CurrentUser() user: any) {
    return this.nuvei.listWorkspaceAddons(user);
  }

  // One add-on's status (polled after 3DS / a bank review). Authorized in the
  // service: the payer, a billing admin of that account, or platform support
  // (users.role 'admin' alone is not enough: customer owners can have it).
  @Get('workspace-addons/:id')
  @UseGuards(JwtAuthGuard)
  async workspaceAddon(@CurrentUser() user: any, @Param('id') id: string) {
    return this.nuvei.getWorkspaceAddon(requireUuid(id, 'add-on id'), user);
  }

  // 3DS "method" step done in the browser: continue the authentication.
  @Post('workspace-addons/:id/3ds/continue')
  @UseGuards(JwtAuthGuard)
  async workspaceAddonThreeDsContinue(@CurrentUser() user: any, @Param('id') id: string) {
    return this.nuvei.workspaceAddonThreeDsContinue(requireUuid(id, 'add-on id'), user?.id);
  }

  // Cancel (the paying user or an account admin): stays unlocked until the
  // paid month ends.
  @Post('workspace-addons/:id/cancel')
  @UseGuards(JwtAuthGuard)
  async cancelWorkspaceAddon(@CurrentUser() user: any, @Param('id') id: string) {
    return this.nuvei.cancelWorkspaceAddon(requireUuid(id, 'add-on id'), user);
  }

  // STAGING-ONLY test hook: make the add-on's renewal due now and run it.
  @Post('workspace-addons/:id/simulate-renewal')
  @UseGuards(JwtAuthGuard)
  async simulateWorkspaceAddonRenewal(@CurrentUser() user: any, @Param('id') id: string) {
    return this.nuvei.simulateWorkspaceAddonRenewal(requireUuid(id, 'add-on id'), user);
  }

  /**
   * 3DS term_url of a Workspace add-on charge (public, like the plan one): hand
   * the CRes to Nuvei, settle the add-on, send the browser back to the
   * Workspace page. It can only ever redirect to our own frontend.
   */
  @Post('workspace-addons/3ds/return/:id')
  async workspaceAddonThreeDsReturnPost(
    @Param('id') id: string,
    @Body() body: any,
    @Query() query: any,
    @Res() res: any,
  ) {
    return this.workspaceAddonThreeDsReturn(id, { ...(query || {}), ...(body || {}) }, res);
  }

  @Get('workspace-addons/3ds/return/:id')
  async workspaceAddonThreeDsReturnGet(@Param('id') id: string, @Query() query: any, @Res() res: any) {
    return this.workspaceAddonThreeDsReturn(id, query || {}, res);
  }

  private async workspaceAddonThreeDsReturn(id: string, form: any, res: any) {
    let redirect = 'https://www.cortexaaicrm.com/dashboard';
    try {
      const out = await this.nuvei.workspaceAddonThreeDsReturn(id, form);
      redirect = out.redirect || redirect;
    } catch (err: any) {
      // Never strand the customer: the Workspace page polls the real outcome.
      this.logger.warn(`workspace add-on 3DS return failed for ${id}: ${err?.message}`);
    }
    res.redirect(302, redirect);
  }

  /**
   * Nuvei verified callback / webhook. Public endpoint. Confirmation of service
   * happens here (not on any frontend redirect). Idempotent. Answers 200 when
   * processed (or a duplicate), 203 when the signature is bad (Nuvei's
   * documented token error) and 409 when processing failed so Nuvei retries.
   */
  @Post('callback')
  async callback(
    @Body() body: any,
    @Headers('x-nuvei-token') token: string,
    @Headers('auth-token') authToken: string,
    @Req() req: any,
    @Res({ passthrough: true }) res: any,
  ) {
    const ref = String(body?.transaction?.dev_reference || body?.order?.dev_reference || '');
    if (/^CP-[0-9a-f-]{36}$/i.test(ref)) {
      // Never trust callback status: re-fetch the transaction from Nuvei.
      const billing = this.moduleRef.get(ProductBillingService, {strict:false});
      return billing.handlePaymentNotification(ref, body);
    }
    if (/^LQ-[0-9a-f-]{36}$/i.test(ref)) {
      const plans = this.moduleRef.get(MarketplacePlansService, {strict:false});
      const out = await plans.handlePaymentCallback(body, token || authToken);
      this.logger.log(`Marketplace callback reference ${ref} -> ${out.handled}`);
      return out;
    }
    const out = await this.nuvei.handleCallback(body, token || authToken);
    // One line per delivery, so support can confirm Nuvei is reaching us.
    const tx = body?.transaction || body || {};
    this.logger.log(
      `Nuvei callback from ${clientIp(req) || '-'}: tx ${tx?.id || '-'} ref ${tx?.dev_reference || '-'} ` +
        `status ${tx?.status ?? '-'}/${tx?.status_detail ?? '-'} -> ${out.handled} (${out.httpStatus || 200})`,
    );
    res.status(out.httpStatus || 200);
    return out;
  }

  @Get('admin/refund-transactions')
  @UseGuards(JwtAuthGuard)
  async adminRefundTransactions(@CurrentUser() user: any, @Query('userId') userId?: string,
    @Query('limit') limit?: string, @Query('offset') offset?: string, @Query('search') search?: string) {
    this.requireTrueAdmin(user);
    // The standalone Refund Payment dialog searches platform payment history.
    // A supplied customer scope is still strictly validated and never ignored.
    const customerId = userId === undefined ? undefined : requireUuid(userId, 'user id');
    return this.nuvei.adminRefundTransactions(customerId, limit, offset, search);
  }

  // Admin: refund a transaction (full, or partial with `amount`).
  @Post('refund')
  @UseGuards(JwtAuthGuard)
  async refund(@CurrentUser() user: any, @Body() body: any) {
    this.requireTrueAdmin(user);
    const raw = body?.amount;
    return this.nuvei.refund({
      transactionId: String(body?.transactionId || ''),
      amount: raw === undefined || raw === null || raw === '' ? undefined : Number(raw),
      adminId: user?.id,
    });
  }

  // Admin: create a Link-to-Pay for a custom Web Solutions quotation.
  @Post('link-to-pay')
  @UseGuards(JwtAuthGuard)
  async linkToPay(@CurrentUser() user: any, @Body() body: any) {
    this.requireTrueAdmin(user);
    return this.nuvei.createLinkToPay({
      amount: Number(body?.amount),
      customerName: String(body?.customerName || ''),
      customerEmail: String(body?.customerEmail || ''),
      description: String(body?.description || ''),
      reference: body?.reference,
      adminId: user?.id,
      // The language of the page the link is created from, so the payer sees
      // their own language as soon as Nuvei honours it on Link to Pay.
      locale: body?.locale,
    });
  }

  private requireTrueAdmin(user: any) {
    if (!this.isTrueAdmin(user)) {
      throw new ForbiddenException('Admins only');
    }
  }
}
