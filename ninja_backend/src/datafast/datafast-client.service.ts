import { Injectable, BadGatewayException } from '@nestjs/common';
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
  async deleteRegistration(token: string) {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(token)) throw new Error("Invalid registration");
    return this.request(`/v1/registrations/${encodeURIComponent(token)}`, undefined, "DELETE");
  }
  private async request(path: string, fields?: Record<string, string>, method?: string): Promise<Record<string, unknown>> {
    const cfg = this.config.requireCheckout();
    const url = new URL(path, cfg.baseUrl);
    const body = fields ? new URLSearchParams(fields) : undefined;
    if (body) {
      body.set('entityId', cfg.entityId);
      body.set('customParameters[SHOPPER_MID]', cfg.mid);
      body.set('customParameters[SHOPPER_TID]', cfg.tid);
      body.delete('testMode');
      if (cfg.env === 'sandbox') body.set('testMode', 'EXTERNAL');
    } else url.searchParams.set('entityId', cfg.entityId);
    try {
      const response = await fetch(url, { method: method || (body ? 'POST' : 'GET'), body, headers: { Authorization: `Bearer ${cfg.token}`, ...(body ? {'Content-Type': 'application/x-www-form-urlencoded'} : {}) }, redirect: 'error', signal: AbortSignal.timeout(20000) });
      const result: unknown = await response.json();
      if (!response.ok || !result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Gateway response requires review');
      return result as Record<string, unknown>;
    } catch {
      // Never log credentials, request bodies or unfiltered gateway responses.
      throw new BadGatewayException('Datafast response unavailable or uncertain; reconcile before retrying');
    }
  }
}
