import { Injectable, ServiceUnavailableException } from '@nestjs/common';

@Injectable()
export class DatafastConfigService {
  get enabled(): boolean { return process.env.DATAFAST_ENABLED === 'true'; }
  requireCheckout() {
    if (!this.enabled) throw new ServiceUnavailableException('Datafast is disabled');
    const env = process.env.DATAFAST_ENV || 'sandbox';
    if (env !== 'sandbox' && env !== 'production') throw new ServiceUnavailableException('Invalid Datafast environment');
    if (process.env.DATAFAST_E2E_ENABLED==='true' && env!=='sandbox') throw new ServiceUnavailableException('E2E requires sandbox');
    const prefix = env === 'sandbox' ? 'DATAFAST_SANDBOX_' : 'DATAFAST_PRODUCTION_';
    const read = (key: string) => {
      const value = process.env[prefix + key]?.trim();
      if (!value) throw new ServiceUnavailableException('Datafast configuration incomplete');
      return value;
    };
    const baseUrl = read('BASE_URL');
    const allowed = env === 'sandbox' ? 'https://eu-test.oppwa.com' : 'https://eu-prod.oppwa.com';
    if (baseUrl !== allowed) throw new ServiceUnavailableException('Unapproved Datafast gateway');
    if (env === 'production' && process.env.DATAFAST_PRODUCTION_APPROVED !== 'true') throw new ServiceUnavailableException('Datafast production not approved');
    const phase = env === 'production' || process.env.DATAFAST_PHASE2_ENABLED === 'true' ? 2 : 1;
    return { env, phase, baseUrl, entityId: read('ENTITY_ID'), token: read('ACCESS_TOKEN'),
      mid: phase === 2 ? read('MID') : null, tid: phase === 2 ? read('TID') : null };
  }

  requireSandboxRecurring() {
    const checkout = this.requireCheckout();
    if (checkout.env !== 'sandbox' || checkout.phase !== 2 ||
        process.env.DATAFAST_SANDBOX_RECURRING_ENABLED !== 'true') {
      throw new ServiceUnavailableException('Sandbox recurring certification disabled');
    }
    const read = (key: string) => {
      const value = process.env['DATAFAST_SANDBOX_RECURRING_' + key]?.trim();
      if (!value) throw new ServiceUnavailableException('Sandbox recurring configuration incomplete');
      return value;
    };
    const baseUrl = read('BASE_URL');
    if (baseUrl !== 'https://eu-test.oppwa.com') throw new ServiceUnavailableException('Unapproved sandbox recurring gateway');
    const entityId = read('ENTITY_ID');
    const channel = read('CHANNEL');
    if (entityId === checkout.entityId || channel.toLowerCase() === process.env.DATAFAST_PHASE2_MERCHANT_NAME?.trim().toLowerCase()) {
      throw new ServiceUnavailableException('Use separate recurring entity and channel');
    }
    return { env: 'sandbox' as const, phase: 2, baseUrl, entityId, token: read('ACCESS_TOKEN'), mid: read('MID'), tid: read('TID'), channel };

  }
}
