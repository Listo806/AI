import { Body, Controller, Delete, Get, Header, Headers, Param, Patch, Post, Query, Req, Res, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request,Response } from 'express';
import { DevInboxGuard, InboxActor } from './dev-inbox.guard';
import { DevInboxService } from './dev-inbox.service';
type InboxRequest=Request & {inboxActor:InboxActor};

@Controller('dev-inbox/auth')
export class DevInboxAuthController {
  constructor(private service:DevInboxService) {}
  @Post('login') @Header('Cache-Control','no-store')
  login(@Body() b:any,@Req() r:Request) {return this.service.login(b?.email,b?.password,r.ip||'unknown');}
  @Post('accept') @Header('Cache-Control','no-store')
  accept(@Body() b:any,@Req() r:Request) {return this.service.accept(b?.token,b?.email,b?.password,r.ip||'unknown');}
}
@Controller('dev-inbox')
@UseGuards(DevInboxGuard)
export class DevInboxController {
  constructor(private service:DevInboxService) {}
  @Get('me') @Header('Cache-Control','no-store')
  me(@Req() r:InboxRequest) {return r.inboxActor;}
  @Post('logout')
  logout(@Req() r:InboxRequest,@Headers('authorization') token:string) {return this.service.logout(r.inboxActor,token);}
  @Get('conversations') @Header('Cache-Control','no-store')
  list(@Req() r:InboxRequest) {return this.service.list(r.inboxActor);}
  @Post('conversations')
  create(@Req() r:InboxRequest,@Body('name') name:unknown) {return this.service.create(r.inboxActor,name);}
  @Delete('conversations/:id')
  removeConversation(@Req() r:InboxRequest,@Param('id') id:string) {return this.service.deleteConversation(r.inboxActor,id);}
  @Get('conversations/:id/messages') @Header('Cache-Control','no-store')
  messages(@Req() r:InboxRequest,@Param('id') id:string,@Query('before') before?:string,@Query('around') around?:string) {return this.service.messages(r.inboxActor,id,before,around);}
  @Post('conversations/:id/messages')
  @UseInterceptors(FilesInterceptor('files',3,{storage:memoryStorage(),limits:{fileSize:8*1024*1024,files:3,fields:1,fieldSize:120000,parts:4}}))
  post(@Req() r:InboxRequest,@Param('id') id:string,@Body('body') body:unknown,@UploadedFiles() files:Express.Multer.File[]) {return this.service.post(r.inboxActor,id,body,files||[]);}
  @Post('conversations/:id/read')
  read(@Req() r:InboxRequest,@Param('id') id:string,@Body('last') last:string) {return this.service.read(r.inboxActor,id,last);}
  @Patch('conversations/:id/messages/:message/pin')
  pin(@Req() r:InboxRequest,@Param('id') id:string,@Param('message') message:string,@Body('pinned') pinned:unknown) {return this.service.pin(r.inboxActor,id,message,pinned);}
  @Get('files/:id')
  async file(@Req() r:InboxRequest,@Param('id') id:string,@Res() res:Response) {
    const f=await this.service.file(r.inboxActor,id);
    // All shared files are untrusted. Never serve inline executable HTML/SVG.
    res.setHeader('Content-Type','application/octet-stream');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cache-Control','private, no-store');
    res.attachment(f.name);
    res.setHeader('Content-Type','application/octet-stream');
    res.send(f.content);
  }
  @Get('search') @Header('Cache-Control','no-store')
  search(@Req() r:InboxRequest,@Query('q') q:unknown,@Query('filter') filter='all') {return this.service.search(r.inboxActor,q,filter);}
  @Get('notes') @Header('Cache-Control','no-store')
  notes(@Req() r:InboxRequest) {return this.service.notes(r.inboxActor);}
  @Delete('notes/:id')
  removeNote(@Req() r:InboxRequest,@Param('id') id:string) {return this.service.deleteNote(r.inboxActor,id);}
  @Get('notes/:id') @Header('Cache-Control','no-store')
  note(@Req() r:InboxRequest,@Param('id') id:string) {return this.service.note(r.inboxActor,id);}
  @Post('notes')
  save(@Req() r:InboxRequest,@Body() b:any) {return this.service.saveNote(r.inboxActor,b?.title,b?.body);}
  @Patch('notes/:id')
  update(@Req() r:InboxRequest,@Param('id') id:string,@Body() b:any) {return this.service.saveNote(r.inboxActor,b?.title,b?.body,id);}
  @Post('conversations/:id/invite')
  invite(@Req() r:InboxRequest,@Param('id') id:string,@Body('email') email:unknown) {return this.service.invite(r.inboxActor,id,email);}
}
