import { Controller, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { DatabaseService } from '../database/database.service';

// Deliberately accessible before payment; only the authenticated user's own event.
@Controller('analytics/checkout-events')
@UseGuards(JwtAuthGuard)
export class CheckoutEventsController {
  constructor(private readonly db: DatabaseService) {}
  @Post('start')
  async start(@CurrentUser() user: any) {
    await this.db.query('INSERT INTO analytics_checkout_starts(user_id) VALUES($1) ON CONFLICT(user_id) DO NOTHING', [user.id]);
    return { recorded: true };
  }
}
