import { v53User } from './datafast-v53.guard';
import { DatafastE2eService } from './datafast-e2e.service';
import { DatafastRenewalConsentService } from './datafast-renewal-consent.service';
import { DatafastSandboxCertificationService } from './datafast-sandbox-certification.service';
import { Body, Query, Ip, Delete, Controller, Get, Post, Param, ParseUUIDPipe, UseGuards, Header } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { DatafastCheckoutService } from './datafast-checkout.service';
import { DatafastVerificationService } from './datafast-verification.service';
import { DatafastRegistrationService } from './datafast-registration.service';
@Controller('datafast')
@UseGuards(JwtAuthGuard)
export class DatafastController {
  constructor(private renewalConsent: DatafastRenewalConsentService, private checkout: DatafastCheckoutService, private verification: DatafastVerificationService, private registrations: DatafastRegistrationService, private certification: DatafastSandboxCertificationService, private e2e: DatafastE2eService) {}
  @Header('Cache-Control','no-store')
  @Get('certification/phase2/:orderId') phase2Evidence(@CurrentUser() user:any,@Param('orderId',new ParseUUIDPipe()) id:string){return this.verification.phase2Evidence(user.id,id);}
  @Header('Cache-Control','no-store')
  @Post('certification/phase2/:orderId/collect') collectPhase2Evidence(@CurrentUser() user:any,@Param('orderId',new ParseUUIDPipe()) id:string){return this.verification.collectPhase2Evidence(user.id,id);}
  @Get('certification/e2e/:orderId') e2eEvidence(@CurrentUser() user:any,@Param('orderId',new ParseUUIDPipe()) id:string){return this.e2e.evidence(user.id,id);}
  @Get('certification/recurring/:orderId') recurringTestStatus(@CurrentUser() user:any,@Param('orderId',new ParseUUIDPipe()) id:string){return this.certification.status(user.id,id);}
  @Post('certification/recurring/:orderId') recurringTest(@CurrentUser() user:any,@Param('orderId',new ParseUUIDPipe()) id:string,@Body() body:any,@Ip() ip:string){return this.certification.run(user.id,id,body,ip);}
  @Post('certification/recurring/:orderId/reconcile') reconcileRecurringTest(@CurrentUser() user:any,@Param('orderId',new ParseUUIDPipe()) id:string){return this.certification.reconcile(user.id,id);}
  @Get('recurring/:team') recurring(@CurrentUser() user:any,@Param('team') team:string){return this.renewalConsent.get(user.id,team);}
  @Post('recurring/:team') setRecurring(@CurrentUser() user:any,@Param('team') team:string,@Body() body:any){return this.renewalConsent.set(user.id,team,body);}
  @Header('Cache-Control','no-store')
  @Get('v54/quote') v54Quote(@CurrentUser() user:any,@Query('plan') plan:string,@Query('billing') billing:string){return this.checkout.v54Quote(user.id,plan,billing);}
  @Header('Cache-Control','no-store')
  @Get('v54/checkout/:id/review') v54Review(@CurrentUser() user:any,@Param('id',new ParseUUIDPipe()) id:string,@Query('billing') billing:string){return this.checkout.reviewV54(user.id,id,billing);}
  @Post('v54/checkout') v54Create(@CurrentUser() user:any,@Body() body:any,@Ip() ip:string){return this.checkout.createV54(user.id,body,ip);}
  @Get('quote') quote(@CurrentUser() user:any,@Query('plan') plan:string,@Query('billing') billing:string){return this.checkout.quote(user.id,plan,billing);}
  @Header('Cache-Control','no-store')
  @Get('certification/v53/next') v53Next(@CurrentUser() user:any){return this.checkout.certificationNext(user.id);}
  @Get('availability') availability(@CurrentUser() user: any) { return { certificationV53:v53User(user.id), production: this.checkout.productionAvailable(user.id), enabled: this.checkout.available(user.id), phase2: this.checkout.available(user.id) && process.env.DATAFAST_PHASE2_ENABLED === 'true', tokenization: !this.checkout.productionAvailable(user.id) && this.checkout.available(user.id) && process.env.DATAFAST_PHASE2_ENABLED === 'true' && process.env.DATAFAST_TOKENIZATION_ENABLED === 'true', sandboxRecurringCertification: this.checkout.available(user.id) && !this.checkout.productionAvailable(user.id) && process.env.DATAFAST_PHASE2_ENABLED === 'true' && process.env.DATAFAST_TOKENIZATION_ENABLED === 'true' && process.env.DATAFAST_SANDBOX_RECURRING_ENABLED === 'true' }; }
  @Post('checkout/:id/verify') verify(@CurrentUser() user: any, @Param('id') id: string, @Body() body: any) { return this.verification.verify(user.id,id,body?.resourcePath); }
  @Get('registrations') list(@CurrentUser() user: any) { return this.registrations.list(user.id); }
  @Delete('registrations/:id') remove(@CurrentUser() user: any, @Param('id') id: string) { return this.registrations.remove(user.id,id); }
  @Post('checkout') create(@CurrentUser() user: any, @Body() body: any, @Ip() ip: string) { return this.checkout.create(user.id,body,ip); }
}
