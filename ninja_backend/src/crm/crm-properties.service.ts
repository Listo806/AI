import { resolveWorkspaceContext, assertWorkspaceAssignee } from '../workspaces/workspace-context';
import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

export type CrmPropertyStatus = 'available' | 'reserved' | 'sold';

const API_TO_DB_STATUS: Record<CrmPropertyStatus, string> = {
  available: 'published',
  reserved: 'reserved',
  sold: 'sold',
};

export interface CrmPropertyFeedItem {
  id: string;
  title: string;
  price: number | null;
  status: string;
  cover_image_url: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  square_feet: number | null;
  area_m2: number | null;
  whatsapp_number: string | null;
  assigned_agent_id: string | null;
  project_id: string | null;
  updated_at: Date;
}

@Injectable()
export class CrmPropertiesService {
  constructor(private readonly db: DatabaseService) {}

  /**
   * CRM property feed. Scoped by teamId (from current user). Optional filters: project_id, agent_id.
   * Cover image derived from property_media (is_primary or first image).
   */
  async feed(params: {
    teamId: string | null;
    userId: string;
    projectId?: string;
    agentId?: string;
  }): Promise<CrmPropertyFeedItem[]> {
    const conditions: string[] = [];
    const queryParams: unknown[] = [];
    let paramIndex = 1;

    if (params.teamId) {
      conditions.push(`p.team_id = $${paramIndex++}`);
      queryParams.push(params.teamId);
      conditions.push(`p.workspace_instance_id = $${paramIndex++}`);
      queryParams.push(await resolveWorkspaceContext(this.db, params.teamId, params.userId, false));
    } else {
      conditions.push(`p.created_by = $${paramIndex++}`);
      queryParams.push(params.userId);
      conditions.push(`p.team_id IS NULL`);
    }

    if (params.projectId) {
      conditions.push(`p.project_id = $${paramIndex++}`);
      queryParams.push(params.projectId);
    }

    if (params.agentId) {
      conditions.push(`p.assigned_agent_id = $${paramIndex++}`);
      queryParams.push(params.agentId);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const query = `
      SELECT
        p.id,
        p.title,
        p.price,
        p.status,
        p.bedrooms,
        p.bathrooms,
        p.square_feet,
        p.whatsapp_number,
        p.assigned_agent_id,
        p.project_id,
        p.updated_at,
        (
          SELECT pm.url
          FROM property_media pm
          WHERE pm.property_id = p.id
          ORDER BY pm.is_primary DESC NULLS LAST, pm.display_order ASC
          LIMIT 1
        ) AS cover_image_url
      FROM properties p
      ${whereClause}
      ORDER BY p.updated_at DESC
    `;

    const { rows } = await this.db.query(query, queryParams);

    return rows.map((r: any) => ({
      id: r.id,
      title: r.title || '',
      price: r.price != null ? Number(r.price) : null,
      status: r.status,
      cover_image_url: r.cover_image_url || null,
      bedrooms: r.bedrooms != null ? r.bedrooms : null,
      bathrooms: r.bathrooms != null ? Number(r.bathrooms) : null,
      square_feet: r.square_feet != null ? r.square_feet : null,
      area_m2: r.square_feet != null ? Math.round(r.square_feet * 0.092903) : null,
      whatsapp_number: r.whatsapp_number || null,
      assigned_agent_id: r.assigned_agent_id || null,
      project_id: r.project_id || null,
      updated_at: r.updated_at,
    }));
  }

  /**
   * Assign agent to a property. Verifies property exists and user has access (team or owner).
   */
  async assignAgent(
    propertyId: string,
    agentId: string,
    userId: string,
    teamId: string | null,
  ): Promise<{ ok: boolean }> {
    const workspace = teamId ? await resolveWorkspaceContext(this.db, teamId, userId, false) : null;
    const property = await this.getPropertyForUpdate(propertyId, userId, teamId, workspace);
    if (!property) throw new NotFoundException('Property not found');

    await assertWorkspaceAssignee(this.db, teamId, workspace, agentId, userId);
    await this.db.query(
      `UPDATE properties SET assigned_agent_id = $1, updated_at = NOW() WHERE id = $2 AND team_id IS NOT DISTINCT FROM $3::uuid AND workspace_instance_id IS NOT DISTINCT FROM $4::uuid AND ($3::uuid IS NOT NULL OR created_by=$5)`,
      [agentId, propertyId, teamId, workspace, userId],
    );
    return { ok: true };
  }

  /**
   * Update CRM status. API: available | reserved | sold. Sets reserved_at / sold_at accordingly.
   */
  async updateStatus(
    propertyId: string,
    status: CrmPropertyStatus,
    userId: string,
    teamId: string | null,
  ): Promise<{ ok: boolean }> {
    const workspace = teamId ? await resolveWorkspaceContext(this.db, teamId, userId, false) : null;
    const property = await this.getPropertyForUpdate(propertyId, userId, teamId, workspace);
    if (!property) throw new NotFoundException('Property not found');

    const dbStatus = API_TO_DB_STATUS[status];
    if (!dbStatus) throw new ForbiddenException('Invalid status');

    const now = new Date();
    if (status === 'reserved') {
      await this.db.query(
        `UPDATE properties SET status = $1, reserved_at = $2, updated_at = $2 WHERE id = $3 AND team_id IS NOT DISTINCT FROM $4::uuid AND workspace_instance_id IS NOT DISTINCT FROM $5::uuid AND ($4::uuid IS NOT NULL OR created_by=$6)`,
        [dbStatus, now, propertyId, teamId, workspace, userId],
      );
    } else if (status === 'sold') {
      await this.db.query(
        `UPDATE properties SET status = $1, sold_at = $2, updated_at = $2 WHERE id = $3 AND team_id IS NOT DISTINCT FROM $4::uuid AND workspace_instance_id IS NOT DISTINCT FROM $5::uuid AND ($4::uuid IS NOT NULL OR created_by=$6)`,
        [dbStatus, now, propertyId, teamId, workspace, userId],
      );
    } else {
      await this.db.query(
        `UPDATE properties SET status = $1, updated_at = $2 WHERE id = $3 AND team_id IS NOT DISTINCT FROM $4::uuid AND workspace_instance_id IS NOT DISTINCT FROM $5::uuid AND ($4::uuid IS NOT NULL OR created_by=$6)`,
        [dbStatus, now, propertyId, teamId, workspace, userId],
      );
    }
    return { ok: true };
  }

  /**
   * User can update property if: they created it, or it belongs to their team (team_id),
   * or it belongs to a team they own (owner_id = userId).
   */
  private async getPropertyForUpdate(
    propertyId: string,
    userId: string,
    teamId: string | null,
    workspace: string | null,
  ): Promise<{ id: string } | null> {
    const { rows } = await this.db.query(
      `SELECT p.id FROM properties p
       WHERE p.id = $1
         AND p.team_id IS NOT DISTINCT FROM $3::uuid
         AND p.workspace_instance_id IS NOT DISTINCT FROM $4::uuid
         AND ($3::uuid IS NOT NULL OR p.created_by=$2)`,
      [propertyId, userId, teamId, workspace],
    );
    return rows[0] || null;
  }
}
