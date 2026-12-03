import { ChartsChallengePaymentService } from './charts-challenge-payment.service';
import { ChartsDemoTradingService } from './charts-demo-trading.service';
import { ChartsDemoAccountService } from './charts-demo-account.service';
import { Controller, Get, Post, Body, Req, Res, Param, Query, ParseUUIDPipe, UseGuards, ForbiddenException, ServiceUnavailableException, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SecurityService } from '../auth/security.service';
import { AuthService } from '../auth/auth.service';
import { createHmac, timingSafeEqual } from 'crypto';
import { ChartsSubscriptionService } from './charts-subscription.service';
import { ChartsAiService } from './charts-ai.service';

// Persistent, bounded Charts session; every request still checks revocation and access.
const CHARTS_SESSION_SECONDS = 30 * 24 * 60 * 60;

@Controller('charts')
export class ChartsController {
  constructor(private readonly security: SecurityService, private readonly auth: AuthService, private readonly chartsAi: ChartsAiService, private readonly subscriptions: ChartsSubscriptionService, private readonly demo: ChartsDemoAccountService, private readonly trading: ChartsDemoTradingService, private readonly challengePayments: ChartsChallengePaymentService) {}
  private async demoUser(req:any, write=false) {
    if(write && !['https://cortexaaicrm.com','https://www.cortexaaicrm.com'].includes(String(req.headers.origin||''))) throw new ForbiddenException('Invalid Charts request origin');
    return this.validateChartsSession(req);
  }
  @Get('demo/profile')
  async demoProfile(@Req() req:any,@Res({passthrough:true}) res:any) {
    res.setHeader('Cache-Control','no-store');
    const user=await this.auth.validateUser(await this.demoUser(req));
    if(!user) throw new UnauthorizedException();
    return {name:user.name,email:user.email};
  }
  @Get('demo/accounts')
  async demoAccounts(@Req() req:any,@Res({passthrough:true}) res:any) { res.setHeader('Cache-Control','no-store'); return this.demo.list(await this.demoUser(req)); }
  @Post('demo/accounts')
  async demoCreate(@Req() req:any,@Body() body:any) { return this.demo.create(await this.demoUser(req,true),body); }
  @Post('demo/accounts/:id/timezone')
  async demoTimezone(@Req() req:any,@Param('id',ParseUUIDPipe) id:string,@Body() body:any) { return this.demo.setTimezone(await this.demoUser(req,true),id,body?.timezone); }
  @Get('demo/accounts/:id')
  async demoSnapshot(@Req() req:any,@Param('id',ParseUUIDPipe) id:string,@Res({passthrough:true}) res:any) { res.setHeader('Cache-Control','no-store'); return this.trading.snapshot(await this.demoUser(req),id); }
  @Get('demo/accounts/:id/valuation')
  async demoValuation(@Req() req:any,@Param('id',ParseUUIDPipe) id:string,@Res({passthrough:true}) res:any) { res.setHeader('Cache-Control','no-store'); return this.trading.snapshot(await this.demoUser(req),id); }
  @Get('demo/accounts/:id/history')
  async demoHistory(@Req() req:any,@Param('id',ParseUUIDPipe) id:string,@Query() query:any,@Res({passthrough:true}) res:any) { res.setHeader('Cache-Control','no-store'); return this.demo.history(await this.demoUser(req),id,query); }
  @Post('demo/accounts/:id/funding')
  async demoFunding(@Req() req:any,@Param('id',ParseUUIDPipe) id:string,@Body() body:any) { return this.demo.funding(await this.demoUser(req,true),id,body); }
  @Post('demo/accounts/:id/commands')
  async demoCommand(@Req() req:any,@Param('id',ParseUUIDPipe) id:string,@Body() body:any) { return this.trading.command(await this.demoUser(req,true),id,body); }
  @Get('demo/challenge/status') async challengeStatus(@Req() req:any,@Res({passthrough:true}) res:any){res.setHeader('Cache-Control','no-store');return this.challengePayments.status(await this.demoUser(req));}
  @Post('demo/challenge/checkout') async challengeCheckout(@Req() req:any,@Body() b:any){return this.challengePayments.checkout(await this.demoUser(req,true),b?.plan);}
  @Post('demo/challenge/payments/:id/receipt') async challengeReceipt(@Req() req:any,@Param('id',ParseUUIDPipe) id:string,@Body() b:any){return this.challengePayments.receipt(await this.demoUser(req,true),id,b);}
  private secret() {
    const secret = process.env.CHARTS_SESSION_SECRET;
    if (!secret || secret.length < 32) throw new ServiceUnavailableException('Charts session secret is not configured');
    return secret;
  }
  private async owner(id: string) {
    const allowed = process.env.CHARTS_OWNER_USER_ID;
    if (allowed && id===allowed) return;
    const access=await this.subscriptions.access(id);
    if (!access.paidActive) throw new ForbiddenException('Charts requires an active paid subscription');
  }
  private sign(payload: string) { return createHmac('sha256', this.secret()).update(payload).digest('base64url'); }
  @Post('session')
  @UseGuards(JwtAuthGuard)
  async create(@Req() req: any, @Res({passthrough:true}) res: any) {
    await this.owner(String(req.user?.id || ''));
    const sid = req.user?.sessionId || req.user?.sid || null;
    if (!sid) throw new UnauthorizedException('Please sign in again to open Charts');
    // Recheck owner and session at the validation endpoint on every request.
    const payload = Buffer.from(JSON.stringify({id:req.user.id, sid, exp:Date.now()+CHARTS_SESSION_SECONDS*1000})).toString('base64url');
    const token = `${payload}.${this.sign(payload)}`;
    res.setHeader('Set-Cookie', `cortexa_charts=${token}; Path=/charts; Domain=.cortexaaicrm.com; HttpOnly; Secure; SameSite=Lax; Max-Age=${CHARTS_SESSION_SECONDS}`);
    res.setHeader('Cache-Control','no-store');
    return {ok:true,redirect:'/charts/app/'};
  }
  private async validateChartsSession(req: any): Promise<string> {
    const token = /(?:^|;\s*)cortexa_charts=([^;]+)/.exec(String(req.headers.cookie || ''))?.[1] || '';
    const [payload,signature,...extra] = token.split('.');
    if (!payload || !signature || extra.length) throw new UnauthorizedException();
    const expected = Buffer.from(this.sign(payload)); const supplied = Buffer.from(signature);
    if (expected.length !== supplied.length || !timingSafeEqual(expected,supplied)) throw new UnauthorizedException();
    let session: any;
    try { session = JSON.parse(Buffer.from(payload,'base64url').toString()); } catch { throw new UnauthorizedException(); }
    if (!session?.id || !Number.isFinite(session.exp) || session.exp < Date.now()) throw new UnauthorizedException();
    await this.owner(String(session.id));
    if (!(await this.auth.validateUser(session.id))) throw new UnauthorizedException();
    if (!session.sid || !(await this.security.sessionValid(session.id,session.sid))) throw new UnauthorizedException();
    return String(session.id);
  }
  @Get('validate')
  async validate(@Req() req: any, @Res({passthrough:true}) res: any) {
    res.setHeader('Cache-Control','no-store');
    return {ok:true,userId:await this.validateChartsSession(req)};
  }
  // Private Netlify-to-Render analysis endpoint. Never expose this secret to the browser.
  @Post('analysis/internal')
  async internalAnalysis(@Req() req: any, @Body() body: unknown) {
    const expected = process.env.CHARTS_TRUSTED_PROXY_SECRET;
    const supplied = String(req.headers['x-cortexa-proxy-secret'] || '');
    if (!expected || expected.length < 32 || supplied.length !== expected.length ||
        !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied)))
      throw new UnauthorizedException('Trusted Charts proxy required');
    const user = String(req.headers['x-cortexa-authenticated-user'] || '');
    if (!user || !/^[-a-zA-Z0-9_:.@]{1,160}$/.test(user)) throw new UnauthorizedException();
    await this.owner(user);
    return this.chartsAi.analyze(body, user);
  }
  @Post('analysis')
  async analysis(@Req() req: any, @Res() res: any, @Body() body: unknown) {
    return this.proxyCharts(req,res,body,'analysis');
  }
  @Post('engine')
  async engine(@Req() req: any, @Res() res: any, @Body() body: unknown) {
    return this.proxyCharts(req,res,body,'engine');
  }
  private async proxyCharts(req: any, res: any, body: unknown, endpoint: 'analysis'|'engine') {
    res.setHeader('Cache-Control','no-store');
    const userId=await this.validateChartsSession(req);
    // Browser calls must be same-origin; never trust client-supplied identity headers.
    const origin=String(req.headers.origin||'');
    if(origin!=='https://www.cortexaaicrm.com' && origin!=='https://cortexaaicrm.com')
      throw new ForbiddenException('Invalid Charts request origin');
    const referer=String(req.headers.referer||'');
    if(!referer.startsWith(origin+'/charts/'))throw new ForbiddenException('Invalid Charts referrer');
    const raw=JSON.stringify(body);
    if(!raw || raw==='undefined' || Buffer.byteLength(raw,'utf8')>(endpoint==='engine'?900000:180000))throw new BadRequestException('Invalid analysis request size');
    const secret=process.env.CHARTS_TRUSTED_PROXY_SECRET;
    const upstream=process.env.CHARTS_WORKER_ORIGIN;
    if(!secret||secret.length<32||!upstream)throw new ServiceUnavailableException('Charts AI proxy is not configured');
    let target:URL;
    try {
      target=new URL(upstream);
      if(target.protocol!=='https:'||target.username||target.password||target.search||target.hash||target.pathname!=='/')
        throw Error();
    }catch{throw new ServiceUnavailableException('Invalid Charts Worker origin');}
    target.pathname='/api/'+endpoint;
    let response:Response;
    try{
      response=await fetch(target,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{
        'content-type':'application/json',
        'origin':target.origin,
        'x-cortexa-proxy-secret':secret,
        'x-cortexa-authenticated-user':userId,
      },body:raw});
    }catch{throw new ServiceUnavailableException('Charts AI is temporarily unavailable');}
    // Bound upstream response even if a gateway or edge is compromised.
    const reader=response.body?.getReader();
    if(!reader)throw new ServiceUnavailableException('Empty Charts AI response');
    const chunks:Uint8Array[]=[];let bytes=0;
    try{
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        bytes+=value.byteLength;
        if(bytes>(endpoint==='engine'?600000:45000))throw new ServiceUnavailableException('Charts AI response too large');
        chunks.push(value);
      }
    }finally{await reader.cancel().catch(()=>undefined);}
    const output=Buffer.concat(chunks.map(c=>Buffer.from(c)));
    res.status(response.status);
    res.type('application/json');
    return res.send(output);
  }
}
