import { DatafastV53VoidService } from './datafast-v53-void.service';
import { AnalyticsModule } from '../analytics/analytics.module';
import { DatafastE2eService } from './datafast-e2e.service';
import { DatafastSandboxCertificationService } from './datafast-sandbox-certification.service';
import { DatafastReconciliationService } from './datafast-reconciliation.service';
import { DatafastAdminController } from './datafast-admin.controller';
import { DatafastRenewalConsentService } from './datafast-renewal-consent.service';
import { Module } from '@nestjs/common';
import { DatafastConfigService } from './datafast-config.service';
import { DatafastClientService } from './datafast-client.service';

import { AuthModule } from '../auth/auth.module';
import { DatafastController } from './datafast.controller';
import { DatafastCheckoutService } from './datafast-checkout.service';

import { DatafastVerificationService } from './datafast-verification.service';
import { DatafastActivationService } from "./datafast-activation.service";
import { DatafastRegistrationService } from './datafast-registration.service';
import { DatafastRecurringService } from "./datafast-recurring.service";
@Module({ imports: [AuthModule, AnalyticsModule], controllers: [DatafastController, DatafastAdminController], providers: [DatafastV53VoidService, DatafastE2eService, DatafastSandboxCertificationService, DatafastReconciliationService, DatafastRenewalConsentService, DatafastRecurringService, DatafastRegistrationService, DatafastActivationService, DatafastVerificationService, DatafastCheckoutService, DatafastConfigService, DatafastClientService], exports: [DatafastConfigService, DatafastClientService] })
export class DatafastModule {}
