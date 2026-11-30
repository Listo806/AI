import { ChartsDemoReviewController } from './charts-demo-review.controller';
import { ChartsDemoTradingService } from './charts-demo-trading.service';
import { ChartsDemoAccountService } from './charts-demo-account.service';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ChartsBillingController } from './charts-billing.controller';
import { ChartsController } from './charts.controller';
import { ChartsAiService } from './charts-ai.service';
import { ChartsSubscriptionService } from './charts-subscription.service';
@Module({imports:[AuthModule],controllers:[ChartsController,ChartsBillingController,ChartsDemoReviewController],providers:[ChartsDemoTradingService,ChartsDemoAccountService,ChartsSubscriptionService,ChartsAiService]})
export class ChartsModule {}
