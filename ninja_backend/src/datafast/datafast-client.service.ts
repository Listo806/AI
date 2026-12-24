import { Injectable, BadGatewayException } from '@nestjs/common';
import { requirePhase2Certification } from './datafast-phase2-evidence';
import { DatafastConfigService } from './datafast-config.service';

// No automatic retries: a timeout may mean the gateway accepted the request.
@Injectable()
export class DatafastClientService {
  constructor(private readonly config: DatafastConfigService) {}
  async createCheckout(fields: Record<string, string>) {
    return this.request('/v1/checkouts', fields);
  }
  async checkoutStatus(checkoutId: string) {
    if (!/^[A-Za-z0-9._-]{1,200}$/.test(checkoutId) || checkoutId === '.' || checkoutId === '..') throw new Error('Invalid checkout ID');
    return this.request(`/v1/checkouts/${encodeURIComponent(checkoutId)}/payment`);
  }
  async certificationCheckoutStatus(checkoutId: string) {
    const cfg=this.config.requireCheckout();
    requirePhase2Certification(cfg);
    if (!/^[A-Za-z0-9._-]{1,200}$/.test(checkoutId) || checkoutId === '.' || checkoutId === '..') throw new Error('Invalid checkout ID');
    // Second function in Datafast guide: GET only, no new payment, no testMode.
    return this.requestResponse(`/v1/checkouts/${encodeURIComponent(checkoutId)}/payment`,undefined,'GET',cfg);
  }
  async sandboxVoid(paymentId:string,amount:string) {
    const cfg=this.config.requireCheckout();
    requirePhase2Certification(cfg);
    if(process.env.DATAFAST_V53_ENABLED!=='true'||process.env.DATAFAST_V53_VOID_APPROVED!=='true'||amount!=='3.12'||
       !/^[A-Za-z0-9_-]{1,200}$/.test(paymentId)) throw new Error('Certification void disabled');
    return this.requestResponse(`/v1/payments/${encodeURIComponent(paymentId)}`,{amount,currency:'USD',paymentType:'RF'},'POST',cfg);
  }
  async deleteRegistration(token: string) {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(token)) throw new Error("Invalid registration");
    return this.request(`/v1/registrations/${encodeURIComponent(token)}`, undefined, "DELETE");
  }
  async sandboxRecurring(token: string, fields: Record<string, string>) {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(token)) throw new Error('Invalid registration');
    const cfg = this.config.requireSandboxRecurring();
    return this.request(`/v1/registrations/${encodeURIComponent(token)}/payments`, fields, 'POST', cfg);
  }

  async sandboxRecurringStatus(merchantTransactionId: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(merchantTransactionId)) throw new Error('Invalid transaction ID');
    return this.request(`/v1/query?merchantTransactionId=${encodeURIComponent(merchantTransactionId)}`, undefined, 'GET', this.config.requireSandboxRecurring());
  }

  private async request(path: string, fields?: Record<string, string>, method?: string, cfg = this.config.requireCheckout()): Promise<Record<string, unknown>> {
    const result=await this.requestResponse(path,fields,method,cfg);
    if (result.httpStatus<200 || result.httpStatus>=300) throw new BadGatewayException('Datafast response unavailable or uncertain; reconcile before retrying');
    return result.response;
  }
  private async requestResponse(path: string, fields?: Record<string,string>, method?: string, cfg = this.config.requireCheckout()): Promise<{response:Record<string,unknown>;httpStatus:number}> {
    const url = new URL(path, cfg.baseUrl);
    const body = fields ? new URLSearchParams(fields) : undefined;
    if (body) {
      body.set('entityId', cfg.entityId);
      if (cfg.mid) body.set('customParameters[SHOPPER_MID]', cfg.mid);
      if (cfg.tid) body.set('customParameters[SHOPPER_TID]', cfg.tid);
      body.delete('testMode');
      if (cfg.env === 'sandbox' && cfg.phase === 2) body.set('testMode', 'EXTERNAL');
    } else url.searchParams.set('entityId', cfg.entityId);
    try {
      const response = await fetch(url, { method: method || (body ? 'POST' : 'GET'), body, headers: { Authorization: `Bearer ${cfg.token}`, ...(body ? {'Content-Type': 'application/x-www-form-urlencoded'} : {}) }, redirect: 'error', signal: AbortSignal.timeout(20000) });
      const result: unknown = await response.json();
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Gateway response requires review');
      return {response:result as Record<string, unknown>,httpStatus:response.status};
    } catch {
      // Never log credentials, request bodies or unfiltered gateway responses.
      throw new BadGatewayException('Datafast response unavailable or uncertain; reconcile before retrying');
    }
  }
}
