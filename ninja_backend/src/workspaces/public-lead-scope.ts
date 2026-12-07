import { ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

/** Resolve from the listing, never from interactive user selection. */
export async function resolvePublicLeadScope(db: DatabaseService, teamId: string | null, propertyId?: string): Promise<string | null> {
  if (!propertyId) {
    if (!teamId) return null;
    throw new ForbiddenException('Listing inquiry routing is unavailable');
  }
  const { rows } = await db.query(`SELECT p.team_id, p.workspace_instance_id, e.status
    FROM properties p LEFT JOIN workspace_entitlements e ON e.team_id=p.team_id AND e.id=p.workspace_instance_id
    WHERE p.id=$1 AND p.team_id IS NOT DISTINCT FROM $2::uuid
    AND p.status IN ('published','approved','active')
    AND NOT EXISTS (SELECT 1 FROM listoqasa_sample_imports s WHERE s.property_id=p.id)`, [propertyId,teamId]);
  const property=rows[0];
  if (!property) throw new ForbiddenException('Listing inquiry routing is unavailable');
  if (!teamId && !property.workspace_instance_id) return null;
  if (!property.workspace_instance_id || property.status !== 'active') throw new ForbiddenException('Listing inquiry routing is unavailable');
  return property.workspace_instance_id;
}
