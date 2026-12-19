import { approvedDatafastCode, datafastResultCode } from './datafast-result.util';
import { Injectable, NotFoundException, ServiceUnavailableException, ConflictException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { DatafastCheckoutService } from './datafast-checkout.service';
import { DatafastClientService } from './datafast-client.service';
@Injectable()
export class DatafastRegistrationService {
  constructor(private db: DatabaseService, private checkout: DatafastCheckoutService, private gateway: DatafastClientService) {}
  private guard(userId: string) {
    if (!this.checkout.available(userId) || this.checkout.productionAvailable(userId) || process.env.DATAFAST_PHASE2_ENABLED !== 'true' || process.env.DATAFAST_TOKENIZATION_ENABLED !== 'true') throw new ServiceUnavailableException('Sandbox tokenization disabled');
  }
  async list(userId: string) {
    this.guard(userId);
    return (await this.db.query("SELECT id,created_at,disabled_at,revoked_at FROM datafast_registrations WHERE user_id=$1 AND environment='sandbox' AND revoked_at IS NULL ORDER BY created_at DESC",[userId])).rows;
  }
  async remove(userId: string,id: string) {
    this.guard(userId);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new NotFoundException('Method unavailable');
    const row = await this.db.transaction(async c => {
      await c.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[userId]);
      const r=(await c.query("SELECT * FROM datafast_registrations WHERE id=$1 AND user_id=$2 AND environment='sandbox' FOR UPDATE",[id,userId])).rows[0];
      if (!r) throw new NotFoundException('Method unavailable');
      if (r.revoked_at) return null;
      if (r.disabled_at) throw new ConflictException('Revocation requires reconciliation');
      const pending=await c.query("SELECT id FROM datafast_checkout_orders WHERE user_id=$1 AND environment='sandbox' AND status IN ('created','pending','review_required')",[userId]);
      if (pending.rows.length) throw new ConflictException('Resolve pending checkout first');
      const tests=await c.query("SELECT id FROM datafast_sandbox_recurring_tests WHERE registration_id=$1 AND status='sending' AND updated_at>now()-interval '2 minutes'",[id]);
      if (tests.rows.length) throw new ConflictException('Resolve pending recurring certification first');
      await c.query('UPDATE datafast_registrations SET disabled_at=now() WHERE id=$1',[id]);
      return r;
    });
    if (!row) return {revoked:true};
    try {
      const result:any=await this.gateway.deleteRegistration(row.registration_id);
      // Data 1, figure 29: a successful Phase 2 sandbox DELETE returns 000.100.112.
      if (!approvedDatafastCode('sandbox',2,datafastResultCode(result)) || result.referencedId !== row.registration_id) throw new Error('Unconfirmed revocation');
      await this.db.query('UPDATE datafast_registrations SET revoked_at=now() WHERE id=$1 AND user_id=$2',[id,userId]);
      return {revoked:true};
    } catch { throw new ServiceUnavailableException('Method disabled locally; gateway revocation requires reconciliation'); }
  }
}
