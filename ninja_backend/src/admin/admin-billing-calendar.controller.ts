import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';
import { AdminBillingCalendarService } from './admin-billing-calendar.service';

@ApiTags('admin-billing-calendar')
@Controller('admin/billing-calendar')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.DEVELOPER)
@ApiBearerAuth('JWT-auth')
export class AdminBillingCalendarController {
  constructor(private readonly billingCalendar: AdminBillingCalendarService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Billing Calendar KPI overview' })
  overview(@Query('month') month?: string) {
    return this.billingCalendar.getOverview(month);
  }

  @Get('month')
  @ApiOperation({ summary: 'Billing Calendar month cells' })
  month(@Query('month') month?: string) {
    return this.billingCalendar.getMonth(month);
  }

  @Get('day/:date')
  @ApiOperation({ summary: 'Billing Calendar selected day details' })
  day(
    @Param('date') date: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    return this.billingCalendar.getDay(date, {
      page: Number(page || 1),
      limit: Number(limit || 7),
      status,
      search,
    });
  }

  @Get('upcoming')
  @ApiOperation({ summary: 'Upcoming billing days' })
  upcoming(@Query('limit') limit?: string) {
    return this.billingCalendar.getUpcoming(Number(limit || 5));
  }

  @Get('activity')
  @ApiOperation({ summary: 'Real multi-provider billing activity' })
  activity(@Query('limit') limit?: string) {
    return this.billingCalendar.getActivity(Number(limit || 5));
  }

  @Get('exceptions')
  @ApiOperation({ summary: 'Billing exception counters' })
  exceptions() {
    return this.billingCalendar.getExceptions();
  }

  @Get('exceptions/records')
  @ApiOperation({ summary: 'Records behind Billing Exceptions cards' })
  exceptionRecords(@Query('type') type?: string, @Query('limit') limit?: string) {
    return this.billingCalendar.getExceptionRecords(type || 'all', Number(limit || 100));
  }

  @Get('transactions/:transactionId')
  @ApiOperation({ summary: 'Get a Paddle transaction for refund/details' })
  transaction(@Param('transactionId') transactionId: string) {
    return this.billingCalendar.getTransaction(transactionId);
  }

  @Post('subscriptions/:subscriptionId/reschedule')
  @ApiOperation({ summary: 'Change selected live billing date after confirmation' })
  reschedule(
    @Param('subscriptionId') subscriptionId: string,
    @Body() body: { entryId?: string; previousBilledAt?: string; previousAmount?: number | null; date?: string; time?: string; nextBilledAt?: string; prorationBillingMode?: string },
  ) {
    return this.billingCalendar.reschedule(subscriptionId, body || {});
  }

  @Post('bulk/reschedule')
  @ApiOperation({ summary: 'Change confirmed billing dates for selected subscriptions' })
  bulkReschedule(
    @Body() body: { subscriptionIds?: string[]; entries?: {subscriptionId:string;entryId:string;date:string;previousBilledAt:string;previousAmount:number|null}[]; date?: string; time?: string; nextBilledAt?: string; prorationBillingMode?: string },
  ) {
    if (!Array.isArray(body?.subscriptionIds) || body.subscriptionIds.length === 0) {
      throw new BadRequestException('subscriptionIds is required');
    }
    return this.billingCalendar.bulkReschedule(body);
  }

  @Post('subscriptions/:subscriptionId/pause')
  @ApiOperation({ summary: 'Pause a Paddle subscription' })
  pause(
    @Param('subscriptionId') subscriptionId: string,
    @Body() body: { immediately?: boolean; resumeAt?: string } = {},
  ) {
    return this.billingCalendar.pause(subscriptionId, body || {});
  }

  @Post('subscriptions/:subscriptionId/cancel')
  @ApiOperation({ summary: 'Cancel a Paddle subscription' })
  cancel(
    @Param('subscriptionId') subscriptionId: string,
    @Body() body: { immediately?: boolean } = {},
  ) {
    return this.billingCalendar.cancel(subscriptionId, body || {});
  }

  @Get('entries/:entryId/reminder')
  @ApiOperation({ summary: 'Read live reminder details without sending an email' })
  reminderPreview(@Param('entryId') entryId: string, @Query('date') date: string) {
    return this.billingCalendar.reminderPreview(entryId, date);
  }

  @Post('entries/:entryId/reminder')
  @ApiOperation({ summary: 'Send the explicitly composed billing reminder' })
  sendReminder(@Param('entryId') entryId: string, @Body() body: any) {
    return this.billingCalendar.sendEntryReminder(entryId, body || {});
  }

  @Post('subscriptions/:subscriptionId/reminder')
  @ApiOperation({ summary: 'Resolve customer + Paddle secure payment-update target for reminder delivery' })
  reminder(@Param('subscriptionId') subscriptionId: string) {
    return this.billingCalendar.getReminderTarget(subscriptionId);
  }

  @Post('subscriptions/:subscriptionId/retry')
  @ApiOperation({ summary: 'Use Paddle-supported recovery behavior without creating duplicate charges' })
  retry(@Param('subscriptionId') subscriptionId: string) {
    return this.billingCalendar.retryPayment(subscriptionId);
  }

  @Post('subscriptions/:subscriptionId/refund')
  @ApiOperation({ summary: 'Request a full/partial Paddle refund adjustment' })
  refund(
    @Param('subscriptionId') subscriptionId: string,
    @Body() body: { transactionId?: string; type?: 'full' | 'partial'; reason?: string; itemId?: string; amount?: string },
  ) {
    return this.billingCalendar.refund(subscriptionId, body || {});
  }
}
