import { AestheticLegacyScopeGuard } from "./aesthetic-legacy-scope.guard";
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { AestheticWellnessController } from './aesthetic-wellness.controller';
import { AestheticWellnessService } from './aesthetic-wellness.service';
import { WorkspaceAiSetupService } from './workspace-ai-setup.service';
import {WorkspacesModule} from "../workspaces/workspaces.module";
import {PaymentGuard} from "../auth/guards/payment.guard";
import {AestheticClientsController} from "./aesthetic-clients.controller";
import {AestheticClientsService} from "./aesthetic-clients.service";

@Module({
  imports: [DatabaseModule, SubscriptionsModule],
  controllers:[AestheticWellnessController,AestheticClientsController],
  providers:[AestheticLegacyScopeGuard,PaymentGuard,AestheticWellnessService,AestheticClientsService],
  exports:[AestheticWellnessService,AestheticClientsService],
})
export class AestheticWellnessModule {}
