import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Res, UploadedFile, UseInterceptors, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { UserRole } from '../users/entities/user.entity';
import { EcuadorBankCheckoutService } from './ecuador-bank-checkout.service';
@Controller('ecuador/bank-checkout')
export class EcuadorBankCheckoutController {
  constructor(private readonly checkout:EcuadorBankCheckoutService) {}
  @Get('bank-details') bankDetails(){return this.checkout.bankDetails();}
  @Post('workspace/:orderId/create') @UseGuards(JwtAuthGuard) createWorkspace(@CurrentUser() u:any,@Param('orderId',ParseUUIDPipe) orderId:string){return this.checkout.createWorkspaceTransfer(u.id,orderId);}
  @Post('workspace-renewal/:cycleId/create') @UseGuards(JwtAuthGuard) createRenewal(@CurrentUser() u:any,@Param('cycleId',ParseUUIDPipe) cycleId:string){return this.checkout.createRenewalTransfer(u.id,cycleId);}
  @Post('create') @UseGuards(JwtAuthGuard) create(@CurrentUser() u:any,@Body() b:any){return this.checkout.create(u.id,String(b?.planKey||''),String(b?.billing||'monthly'),String(b?.source||''),b?.taboolaClickId);}
  @Post(':id/confirm') @UseGuards(JwtAuthGuard) confirm(@CurrentUser() u:any,@Param('id') id:string,@Body() b:any){return this.checkout.confirm(u.id,id,String(b?.bankTransactionReference||''));}
  @Post(':id/workspace-confirm') @UseGuards(JwtAuthGuard) @UseInterceptors(FileInterceptor('receipt',{limits:{fileSize:5*1024*1024,files:1}})) workspaceConfirm(@CurrentUser() u:any,@Param('id',ParseUUIDPipe) id:string,@Body() b:any,@UploadedFile() receipt:Express.Multer.File){return this.checkout.confirm(u.id,id,String(b?.bankTransactionReference||''),receipt);}
  @Get('admin/:id/receipt') @UseGuards(JwtAuthGuard,RolesGuard) @Roles(UserRole.SUPER_ADMIN,UserRole.ADMIN) async receipt(@Param('id',ParseUUIDPipe) id:string,@Res() res:Response){const r=await this.checkout.adminWorkspaceReceipt(id);res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Type',r.mime_type);res.setHeader('Content-Disposition','attachment; filename=receipt');return res.send(r.receipt_data);}
  @Get(':id') @UseGuards(JwtAuthGuard) mine(@CurrentUser() u:any,@Param('id',ParseUUIDPipe) id:string){return this.checkout.mine(u.id,id);}
  @Get('admin/recurring/summary') @UseGuards(JwtAuthGuard,RolesGuard) @Roles(UserRole.SUPER_ADMIN,UserRole.ADMIN) recurringSummary(){return this.checkout.recurringSummary();}
  @Post('admin/:id/refund') @UseGuards(JwtAuthGuard,RolesGuard) @Roles(UserRole.SUPER_ADMIN,UserRole.ADMIN) refund(@CurrentUser() u:any,@Param('id',ParseUUIDPipe) id:string,@Body() b:any){return this.checkout.recordRefund(id,u.id,b);}
  @Get('admin/requests') @UseGuards(JwtAuthGuard,RolesGuard) @Roles(UserRole.SUPER_ADMIN,UserRole.ADMIN) list(){return this.checkout.list();}
  @Post('admin/:id/retry-workspace-setup') @UseGuards(JwtAuthGuard,RolesGuard) @Roles(UserRole.SUPER_ADMIN,UserRole.ADMIN) retryWorkspaceSetup(@Param('id',ParseUUIDPipe) id:string){return this.checkout.retryWorkspaceSetup(id);}
  @Post('admin/:id/review') @UseGuards(JwtAuthGuard,RolesGuard) @Roles(UserRole.SUPER_ADMIN,UserRole.ADMIN) review(@CurrentUser() u:any,@Param('id') id:string,@Body() b:any){return this.checkout.review(id,u.id,b?.approve===true,String(b?.note||''));}
}
