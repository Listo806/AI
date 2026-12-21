import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { PlatformMailModule } from '../platform-mail/platform-mail.module';
import { InternalAdminGuard } from '../admin/internal-admin.guard';
import { DevInboxController,DevInboxAuthController } from './dev-inbox.controller';
import { DevInboxGuard } from './dev-inbox.guard';
import { DevInboxService } from './dev-inbox.service';
@Module({imports:[AuthModule,DatabaseModule,PlatformMailModule],controllers:[DevInboxController,DevInboxAuthController],providers:[DevInboxGuard,InternalAdminGuard,DevInboxService]})
export class DevInboxModule {}
