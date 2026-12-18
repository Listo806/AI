import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { VaRestrictionGuard } from '../auth/guards/va-restriction.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AccountBillingService } from './account-billing.service';

@Controller('subscriptions/account')
@UseGuards(JwtAuthGuard, VaRestrictionGuard)
export class AccountBillingController {
  constructor(private readonly billing: AccountBillingService) {}
  @Get('summary')
  summary(@CurrentUser() user:any) { return this.billing.summary(user.id); }
  @Post('nuvei-card')
  updateNuveiCard(@CurrentUser() user:any,@Body() body:any) { return this.billing.updateNuveiCard(user.id,body?.cardId,body?.confirmRetry); }
  @Post('card-portal')
  cardPortal(@CurrentUser() user:any) { return this.billing.cardPortal(user.id); }
}
