import {
  Controller,
  Get,
  Query,
  UseGuards,
  ParseIntPipe,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { AnalyticsService } from './analytics.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PaymentGuard } from '../auth/guards/payment.guard';
import { VaRestrictionGuard } from '../auth/guards/va-restriction.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('analytics')
@ApiBearerAuth('JWT-auth')
@Controller('analytics')
@UseGuards(JwtAuthGuard, VaRestrictionGuard, PaymentGuard)
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('billing-overview')
  async billingOverview(@CurrentUser() user: any, @Query('days') days = '30', @Query('source') source = 'all', @Query('workspaceId') workspaceId?: string) {
    if (![7, 30, 90].includes(Number(days)) || !['all','taboola','google_ads'].includes(source)) throw new BadRequestException('Invalid analytics filters');
    if (workspaceId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workspaceId)) throw new BadRequestException('Invalid workspace ID');
    return this.analyticsService.getBillingOverview(user.id, user.teamId, Number(days), source, workspaceId);
  }

  @Get('command-center')
  @ApiOperation({ summary: 'Verified Dashboard command center data for the authenticated team' })
  async getCommandCenter(@CurrentUser() user: any, @Query('days') days = '30') {
    const period = Number(days);
    if (![1, 7, 30].includes(period)) throw new BadRequestException('days must be 1, 7 or 30');
    if (!user.teamId) throw new BadRequestException('Active team is required');
    return this.analyticsService.getCommandCenter(user.teamId, period);
  }

  @Get('overview-v2/insights')
  @ApiOperation({ summary: 'Verified period analytics insight metrics' })
  async getOverviewInsights(
    @CurrentUser() user: any,
    @Query('days') days = '30',
    @Query('workspaceId') workspaceId?: string,
    @Query('offsetDays') offsetDays = '0',
  ) {
    const n = Number(days);
    const offset = Number(offsetDays);
    if (![0,1,7,30].includes(offset) || (offset !== 0 && offset !== n)) throw new BadRequestException('Invalid comparison offset');
    if (![1, 7, 30].includes(n)) throw new BadRequestException('days must be 1, 7 or 30');
    if (!user.teamId) throw new BadRequestException('Active team is required');
    if (workspaceId && !/^[a-z0-9_-]{1,80}$/i.test(workspaceId)) throw new BadRequestException('Invalid workspaceId');
    return this.analyticsService.getOverviewInsights(user.teamId,n,workspaceId,offset);
  }

  @Get('overview-v2')
  @ApiOperation({ summary: 'Workspace-scoped analytics overview with period filters' })
  async getOverviewV2(
    @CurrentUser() user: any,
    @Query('days') days = '30',
    @Query('workspaceId') workspaceId?: string,
    @Query('offsetDays') offsetDays = '0',
  ) {
    const n = Number(days);
    const offset = Number(offsetDays);
    if (![0,1,7,30].includes(offset) || (offset !== 0 && offset !== n)) throw new BadRequestException('Invalid comparison offset');
    if (![1, 7, 30].includes(n)) throw new BadRequestException('days must be 1, 7 or 30');
    if (!user.teamId) throw new BadRequestException('Active team is required');
    if (workspaceId && !/^[a-z0-9_-]{1,80}$/i.test(workspaceId)) {
      throw new BadRequestException('Invalid workspaceId');
    }
    return this.analyticsService.getOverviewV2(user.teamId, n, workspaceId, offset);
  }

  /**
   * Get dashboard metrics (comprehensive overview)
   */
  @Get('dashboard')
  @ApiOperation({ summary: 'Get dashboard metrics (comprehensive overview)' })
  @ApiQuery({ name: 'startDate', required: false, description: 'Start date (ISO 8601 format)' })
  @ApiQuery({ name: 'endDate', required: false, description: 'End date (ISO 8601 format)' })
  @ApiResponse({ status: 200, description: 'Dashboard metrics retrieved successfully' })
  async getDashboard(
    @CurrentUser() user: any,
    @Query('startDate') startDateStr?: string,
    @Query('endDate') endDateStr?: string,
  ) {
    const timeRange = this.parseTimeRange(startDateStr, endDateStr);

    return this.analyticsService.getDashboardMetrics(
      user.id,
      user.role,
      user.teamId,
      timeRange,
    );
  }

  /**
   * Get lead metrics
   */
  @Get('leads')
  @ApiOperation({ summary: 'Get lead metrics' })
  @ApiQuery({ name: 'startDate', required: false, description: 'Start date (ISO 8601 format)' })
  @ApiQuery({ name: 'endDate', required: false, description: 'End date (ISO 8601 format)' })
  @ApiResponse({ status: 200, description: 'Lead metrics retrieved successfully' })
  async getLeadMetrics(
    @CurrentUser() user: any,
    @Query('startDate') startDateStr?: string,
    @Query('endDate') endDateStr?: string,
  ) {
    const timeRange = this.parseTimeRange(startDateStr, endDateStr);
    const teamId = user.role === 'admin' ? null : user.teamId;
    const userId = teamId ? null : user.id;
    return this.analyticsService.getLeadMetrics(teamId, userId, timeRange);
  }

  /**
   * Get property metrics
   */
  @Get('properties')
  @ApiOperation({ summary: 'Get property metrics' })
  @ApiQuery({ name: 'startDate', required: false, description: 'Start date (ISO 8601 format)' })
  @ApiQuery({ name: 'endDate', required: false, description: 'End date (ISO 8601 format)' })
  @ApiResponse({ status: 200, description: 'Property metrics retrieved successfully' })
  async getPropertyMetrics(
    @CurrentUser() user: any,
    @Query('startDate') startDateStr?: string,
    @Query('endDate') endDateStr?: string,
  ) {
    const timeRange = this.parseTimeRange(startDateStr, endDateStr);
    return this.analyticsService.getPropertyMetrics(
      user.role === 'admin' ? null : user.teamId,
      timeRange,
    );
  }

  /**
   * Get subscription metrics
   */
  @Get('subscriptions')
  @ApiOperation({ summary: 'Get subscription metrics' })
  @ApiResponse({ status: 200, description: 'Subscription metrics retrieved successfully' })
  async getSubscriptionMetrics(@CurrentUser() user: any) {
    return this.analyticsService.getSubscriptionMetrics(
      user.role === 'admin' ? null : user.teamId,
    );
  }

  /**
   * Get team metrics
   */
  @Get('teams')
  @ApiOperation({ summary: 'Get team metrics' })
  @ApiResponse({ status: 200, description: 'Team metrics retrieved successfully' })
  async getTeamMetrics(@CurrentUser() user: any) {
    return this.analyticsService.getTeamMetrics(
      user.role === 'admin' ? null : user.teamId,
    );
  }

  /**
   * Get user metrics
   */
  @Get('users')
  @ApiOperation({ summary: 'Get user metrics' })
  @ApiQuery({ name: 'startDate', required: false, description: 'Start date (ISO 8601 format)' })
  @ApiQuery({ name: 'endDate', required: false, description: 'End date (ISO 8601 format)' })
  @ApiQuery({ name: 'days', required: false, description: 'Number of days (alternative to date range)' })
  @ApiResponse({ status: 200, description: 'User metrics retrieved successfully' })
  async getUserMetrics(
    @CurrentUser() user: any,
    @Query('startDate') startDateStr?: string,
    @Query('endDate') endDateStr?: string,
    @Query('days') days?: string,
  ) {
    const timeRange = this.parseTimeRange(startDateStr, endDateStr, days);
    return this.analyticsService.getUserMetrics(
      user.role === 'admin' ? null : user.teamId,
      timeRange,
    );
  }

  /**
   * Get activity metrics
   */
  @Get('activity')
  @ApiOperation({ summary: 'Get activity metrics' })
  @ApiQuery({ name: 'startDate', required: false, description: 'Start date (ISO 8601 format)' })
  @ApiQuery({ name: 'endDate', required: false, description: 'End date (ISO 8601 format)' })
  @ApiQuery({ name: 'days', required: false, description: 'Number of days (alternative to date range)' })
  @ApiResponse({ status: 200, description: 'Activity metrics retrieved successfully' })
  async getActivityMetrics(
    @CurrentUser() user: any,
    @Query('startDate') startDateStr?: string,
    @Query('endDate') endDateStr?: string,
    @Query('days') days?: string,
  ) {
    const timeRange = this.parseTimeRange(startDateStr, endDateStr, days);
    return this.analyticsService.getActivityMetrics(
      user.role === 'admin' ? null : user.teamId,
      timeRange,
    );
  }

  /**
   * Parse time range from query parameters
   */
  private parseTimeRange(
    startDateStr?: string,
    endDateStr?: string,
    days?: string,
  ): { startDate: Date; endDate: Date } | undefined {
    if (days) {
      const daysNum = parseInt(days, 10);
      if (isNaN(daysNum) || daysNum < 1) {
        throw new BadRequestException('Invalid days parameter');
      }
      return {
        startDate: new Date(Date.now() - daysNum * 24 * 60 * 60 * 1000),
        endDate: new Date(),
      };
    }

    if (startDateStr || endDateStr) {
      const startDate = startDateStr ? new Date(startDateStr) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const endDate = endDateStr ? new Date(endDateStr) : new Date();

      if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
        throw new BadRequestException('Invalid date format. Use ISO 8601 format (YYYY-MM-DD)');
      }

      if (startDate > endDate) {
        throw new BadRequestException('Start date must be before end date');
      }

      return { startDate, endDate };
    }

    return undefined;
  }
}

