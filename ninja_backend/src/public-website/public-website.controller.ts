import { Body, Controller, Get, Headers, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { PublicWebsiteService } from './public-website.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PaymentGuard } from '../auth/guards/payment.guard';
import { VaRestrictionGuard } from '../auth/guards/va-restriction.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@Controller('public/website-assistant')
export class PublicWebsiteController {
 constructor(private readonly service:PublicWebsiteService){}
 @Get('articles')
 articles(@Headers('origin') origin:string,@Req() req:Request){return this.service.articles(origin,req.ip||'unknown');}
 @Post('turn')
 turn(@Headers('origin') origin:string,@Req() req:Request,@Body() body:any){return this.service.turn(origin,req.ip||'unknown',body);}
 @Post('inbound-email')
 inbound(@Headers('x-website-inbound-secret') secret:string,@Body() body:any){return this.service.inbound(secret,body);}
}
@Controller('website-conversations')
@UseGuards(JwtAuthGuard,VaRestrictionGuard,PaymentGuard)
export class WebsiteConversationsController {
 constructor(private readonly service:PublicWebsiteService){}
 @Get() list(@CurrentUser() user:any){return this.service.staffList(user);}
 @Get(':id') detail(@CurrentUser() user:any,@Param('id') id:string){return this.service.staffDetail(user,id);}
 @Post(':id/action') action(@CurrentUser() user:any,@Param('id') id:string,@Body() body:any){return this.service.staffAction(user,id,body);}
}
