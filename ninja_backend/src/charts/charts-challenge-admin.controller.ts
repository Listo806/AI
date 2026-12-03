import { Controller, Get, Post, Body, Param, Req, UseGuards, ForbiddenException, ParseUUIDPipe, Header } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UserRole } from '../users/entities/user.entity';
import { ChartsChallengePaymentService } from './charts-challenge-payment.service';
@Controller('charts/admin/challenge')
@UseGuards(JwtAuthGuard)
export class ChartsChallengeAdminController {
 constructor(private readonly service:ChartsChallengePaymentService){}
 private admin(req:any){if(![UserRole.SUPER_ADMIN,UserRole.ADMIN].includes(req.user?.internalRole))throw new ForbiddenException();}
 @Get('plans') @Header('Cache-Control','no-store') plans(@Req() r:any){this.admin(r);return this.service.plans();}
 @Post('plans/:plan') price(@Req() r:any,@Param('plan') p:string,@Body() b:any){this.admin(r);return this.service.price(p,b);}
 @Get('orders') @Header('Cache-Control','no-store') orders(@Req() r:any){this.admin(r);return this.service.adminOrders();}
 @Get('orders/:id/receipt') @Header('Cache-Control','no-store') receipt(@Req() r:any,@Param('id',ParseUUIDPipe) id:string){this.admin(r);return this.service.adminReceipt(id);}
 @Post('orders/:id/review') review(@Req() r:any,@Param('id',ParseUUIDPipe) id:string,@Body() b:any){this.admin(r);return this.service.review(id,r.user.id,b);}
}
