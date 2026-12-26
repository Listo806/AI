import { AuthModule } from '../auth/auth.module';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { PlatformMailModule } from '../platform-mail/platform-mail.module';
import { AiAssistantModule } from '../integrations/ai/ai-assistant.module';
import { GoogleCalendarModule } from '../integrations/google-calendar/google-calendar.module';
import { PlansModule } from '../plans/plans.module';
import { PaymentGuard } from '../auth/guards/payment.guard';
import { PublicWebsiteController, WebsiteConversationsController } from './public-website.controller';
import { PublicWebsiteService } from './public-website.service';
@Module({
 imports:[AuthModule,DatabaseModule,PlatformMailModule,AiAssistantModule,GoogleCalendarModule,PlansModule],
 controllers:[PublicWebsiteController,WebsiteConversationsController],
 providers:[PublicWebsiteService,PaymentGuard],
})
export class PublicWebsiteModule {}
