import { Body, Controller, Delete, Get, Header, Headers, Param, Patch, Post, Query, Req, Res, UploadedFile, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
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
  @Get('contacts') @Header('Cache-Control','no-store')
  contacts(@Req() r:InboxRequest) {return this.service.contacts(r.inboxActor);}
  @Post('presence') @Header('Cache-Control','no-store')
  presence(@Req() r:InboxRequest,@Headers('authorization') authorization:string,@Body('view_id') view:unknown,@Body('state') state:unknown) {
    return this.service.presence(r.inboxActor,view,state,authorization);
  }
  @Get('conversations') @Header('Cache-Control','no-store')
  list(@Req() r:InboxRequest) {return this.service.list(r.inboxActor);}
  @Post('conversations')
  create(@Req() r:InboxRequest,@Body('name') name:unknown,@Body('recipient_id') recipient:unknown,@Body('visibility') visibility:unknown) {return this.service.create(r.inboxActor,name,recipient,visibility);}
  @Post('conversations/quick')
  quick(@Req() r:InboxRequest,@Body('recipient_id') recipient:unknown){return this.service.quickConversation(r.inboxActor,recipient);}
  @Get('eligible-developers') @Header('Cache-Control','no-store')
  eligibleDevelopers(@Req() r:InboxRequest){return this.service.eligibleDevelopers(r.inboxActor);}
  @Delete('conversations/:id')
  removeConversation(@Req() r:InboxRequest,@Param('id') id:string) {return this.service.deleteConversation(r.inboxActor,id);}
  @Get('conversations/:id/messages') @Header('Cache-Control','no-store')
  messages(@Req() r:InboxRequest,@Param('id') id:string,@Query('before') before?:string,@Query('around') around?:string) {return this.service.messages(r.inboxActor,id,before,around);}
  @Post('conversations/:id/messages')
  @UseInterceptors(FilesInterceptor('files',3,{storage:memoryStorage(),limits:{fileSize:8*1024*1024,files:3,fields:1,fieldSize:120000,parts:5}}))
  post(@Req() r:InboxRequest,@Param('id') id:string,@Body('body') body:unknown,@UploadedFiles() files:Express.Multer.File[]) {return this.service.post(r.inboxActor,id,body,files||[]);}
  @Post('conversations/:id/read')
  read(@Req() r:InboxRequest,@Param('id') id:string,@Body('last') last:string) {return this.service.read(r.inboxActor,id,last);}
  @Patch('conversations/:id/messages/:message/pin')
  pin(@Req() r:InboxRequest,@Param('id') id:string,@Param('message') message:string,@Body('pinned') pinned:unknown) {return this.service.pin(r.inboxActor,id,message,pinned);}
  @Delete('conversations/:id/messages/:message')
  removeMessage(@Req() r:InboxRequest,@Param('id') id:string,@Param('message') message:string){return this.service.deleteMessage(r.inboxActor,id,message);}
  @Get('pinned') @Header('Cache-Control','no-store')
  pinned(@Req() r:InboxRequest,@Query('before') before?:string){return this.service.pinned(r.inboxActor,before);}
  @Get('activity') @Header('Cache-Control','no-store')
  activity(@Req() r:InboxRequest,@Query('after') after?:string){return this.service.activity(r.inboxActor,after);}
  @Get('preferences') @Header('Cache-Control','no-store')
  preferences(@Req() r:InboxRequest){return this.service.preferences(r.inboxActor);}
  @Patch('preferences')
  savePreferences(@Req() r:InboxRequest,@Body('message_sounds') value:unknown){return this.service.savePreferences(r.inboxActor,value);}
  @Post('developers/invite')
  inviteAll(@Req() r:InboxRequest,@Body('email') email:unknown){return this.service.inviteAll(r.inboxActor,email);}
  @Get('developers') @Header('Cache-Control','no-store')
  developers(@Req() r:InboxRequest){return this.service.developers(r.inboxActor);}
  @Delete('developers/:id')
  revokeDeveloper(@Req() r:InboxRequest,@Param('id') id:string){return this.service.revokeDeveloper(r.inboxActor,id);}
  @Get('access') @Header('Cache-Control','no-store')
  access(@Req() r:InboxRequest){return this.service.access(r.inboxActor);}
  @Delete('access/invitations/:id')
  cancelInvite(@Req() r:InboxRequest,@Param('id') id:string){return this.service.cancelInvite(r.inboxActor,id);}
  @Delete('access/developers/:id')
  revokeAccess(@Req() r:InboxRequest,@Param('id') id:string,@Query('scope') scope:string,@Query('conversation_id') conversation?:string){
    return this.service.revokeAccess(r.inboxActor,id,scope,conversation);
  }
  @Get('transcription/status') @Header('Cache-Control','no-store')
  transcriptionStatus(){return this.service.transcriptionStatus();}
  @Post('transcribe') @Header('Cache-Control','no-store')
  @UseInterceptors(FileInterceptor('audio',{storage:memoryStorage(),limits:{fileSize:8*1024*1024,files:1,fields:2,fieldSize:128,parts:4}}))
  transcribe(@Req() r:InboxRequest,@Body('target') target:unknown,@Body('conversation_id') conversation:unknown,@UploadedFile() audio?:Express.Multer.File){
    return this.service.transcribe(r.inboxActor,target,conversation,audio);
  }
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
  @Get('notes/:id/images/:image')
  async noteImage(@Req() r:InboxRequest,@Param('id') id:string,@Param('image') image:string,@Res() res:Response){
    const f=await this.service.noteImage(r.inboxActor,id,image);
    res.setHeader('Content-Type','application/octet-stream');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cache-Control','private, no-store');
    res.send(f.content);
  }
  @Post('notes')
  @UseInterceptors(FilesInterceptor('images',5,{storage:memoryStorage(),limits:{fileSize:8*1024*1024,files:5,fields:3,fieldSize:500000,parts:9}}))
  save(@Req() r:InboxRequest,@Body() b:any,@UploadedFiles() files:Express.Multer.File[]) {return this.service.saveNote(r.inboxActor,b?.title,b?.body,undefined,b?.image_manifest,files||[]);}
  @Patch('notes/:id')
  @UseInterceptors(FilesInterceptor('images',5,{storage:memoryStorage(),limits:{fileSize:8*1024*1024,files:5,fields:3,fieldSize:500000,parts:9}}))
  update(@Req() r:InboxRequest,@Param('id') id:string,@Body() b:any,@UploadedFiles() files:Express.Multer.File[]) {return this.service.saveNote(r.inboxActor,b?.title,b?.body,id,b?.image_manifest,files||[]);}
  @Post('conversations/:id/invite')
  invite(@Req() r:InboxRequest,@Param('id') id:string,@Body('email') email:unknown) {return this.service.invite(r.inboxActor,id,email);}
}
