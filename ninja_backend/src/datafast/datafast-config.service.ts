import { Injectable, ServiceUnavailableException } from '@nestjs/common';

@Injectable()
export class DatafastConfigService {
  get enabled(): boolean { return process.env.DATAFAST_ENABLED === 'true'; }
  requireCheckout() {
    if (!this.enabled) throw new ServiceUnavailableException('Datafast is disabled');
    const env = process.env.DATAFAST_ENV || 'sandbox';
    if (env !== 'sandbox' && env !== 'production') throw new ServiceUnavailableException('Invalid Datafast environment');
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
    return { env, baseUrl, entityId: read('ENTITY_ID'), token: read('ACCESS_TOKEN'), mid: read('MID'), tid: read('TID') };
  }
}
