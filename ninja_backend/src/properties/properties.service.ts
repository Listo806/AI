import { resolveWorkspaceContext, assertWorkspaceAssignee } from '../workspaces/workspace-context';
import type { DirectoryLocation } from '../listings/location-directory';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import {
  Property,
  PropertyStatus,
  CreatePropertyDto,
  UpdatePropertyDto,
  PropertyMedia,
  ListingCategory,
} from "./entities/property.entity";
import { sanitizeAmenities } from "./amenities.constants";
import { EventLoggerService } from "../analytics/events/event-logger.service";
import { StorageService } from "../integrations/storage/storage.service";
import { WebhooksService } from "../integrations/webhooks/webhooks.service";

const MAX_IMAGES_PER_PROPERTY = 20;
const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 100;

/** Allowed values for property_type (marketplace filter and validation) */
const PROPERTY_TYPE_VALUES = [
  "house",
  "apartment",
  "land",
  "commercial",
  "villa",
  "office",
  "retail",
  "warehouse",
  "apartment_development",
  "house_development",
  "mixed_use_development",
] as const;

@Injectable()
export class PropertiesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly eventLogger: EventLoggerService,
    private readonly storageService: StorageService,
    private readonly webhooksService: WebhooksService,
  ) {}

  /** User can assign to team only if they belong to it (member or owner). */
  private async propertyWorkspace(userId: string, teamId: string | null, legacyOnly = false): Promise<string | null> {
    if (!teamId) return null;
    const { rows } = await this.db.query('SELECT 1 FROM workspace_entitlements WHERE team_id=$1 LIMIT 1', [teamId]);
    if (rows.length) return resolveWorkspaceContext(this.db, teamId, userId, legacyOnly);
    await this.ensureUserBelongsToTeam(userId, teamId);
    return null;
  }
  private async assertPropertyScope(id: string, userId: string, teamId: string | null): Promise<void> {
    const workspace = await this.propertyWorkspace(userId, teamId);
    const { rows } = await this.db.query(`SELECT 1 FROM properties WHERE id=$1 AND team_id IS NOT DISTINCT FROM $2::uuid
      AND workspace_instance_id IS NOT DISTINCT FROM $3::uuid AND ($2::uuid IS NOT NULL OR created_by=$4)`, [id, teamId || null, workspace, userId]);
    if (!rows.length) throw new ForbiddenException('Property outside selected workspace');
  }

  private async ensureUserBelongsToTeam(
    userId: string,
    teamId: string,
  ): Promise<void> {
    const { rows } = await this.db.query(
      `SELECT 1 FROM teams t WHERE t.id = $1 AND t.owner_id = $2
       UNION ALL
       SELECT 1 FROM users u WHERE u.id = $2 AND u.team_id = $1
       LIMIT 1`,
      [teamId, userId],
    );
    if (!rows.length) {
      throw new ForbiddenException(
        "You can only assign properties to teams you belong to",
      );
    }
  }

  /** Thumbnail fallback: primary image, else first by display_order. */
  private async getThumbnailFallback(
    propertyId: string,
  ): Promise<string | null> {
    const { rows } = await this.db.query(
      `SELECT url FROM property_media
       WHERE property_id = $1 AND type = 'image'
       ORDER BY is_primary DESC, display_order ASC
       LIMIT 1`,
      [propertyId],
    );
    return rows[0]?.url ?? null;
  }

  private async attachThumbnailUrl<
    T extends { id: string; thumbnailUrl?: string | null },
  >(p: T): Promise<T & { thumbnailUrl: string | null }> {
    const url =
      p.thumbnailUrl != null && p.thumbnailUrl !== ""
        ? p.thumbnailUrl
        : await this.getThumbnailFallback(p.id);
    return { ...p, thumbnailUrl: url || null };
  }

  private async attachThumbnailUrlList<
    T extends { id: string; thumbnailUrl?: string | null },
  >(list: T[]): Promise<(T & { thumbnailUrl: string | null })[]> {
    const idsNeedingFallback = list
      .filter((p) => p.thumbnailUrl == null || p.thumbnailUrl === "")
      .map((p) => p.id);
    let fallbackMap: Record<string, string> = {};
    if (idsNeedingFallback.length > 0) {
      const { rows } = await this.db.query(
        `SELECT DISTINCT ON (property_id) property_id as "propertyId", url
         FROM property_media
         WHERE property_id = ANY($1::uuid[]) AND type = 'image'
         ORDER BY property_id, is_primary DESC, display_order ASC`,
        [idsNeedingFallback],
      );
      fallbackMap = rows.reduce(
        (acc, r) => ({ ...acc, [r.propertyId]: r.url }),
        {},
      );
    }
    return list.map((p) => ({
      ...p,
      thumbnailUrl:
        (p.thumbnailUrl != null && p.thumbnailUrl !== ""
          ? p.thumbnailUrl
          : fallbackMap[p.id]) || null,
    }));
  }

  /** Product-specific Vacation Rentals quota. Drafts do not consume slots.
   * Never treat an unknown product or absent payment as unlimited. */
  private async assertVacationCapacity(userId: string, excludingId?: string, db: {query:(sql:string,args?:any[])=>Promise<any>} = this.db): Promise<void> {
    const paid = await db.query(`SELECT plan_key,period_end FROM product_billing_enrollments
      WHERE user_id=$1 AND status='active' AND parent_id IS NULL
        AND refund_status IS DISTINCT FROM 'confirmed' AND period_end>NOW()
        AND plan_key IN ('vacation_rentals.starter','vacation_rentals.growth','vacation_rentals.premium')`, [userId]);
    if (!paid.rows.length) throw new ForbiddenException('An active Vacation Rentals subscription is required');
    const max = paid.rows.some((r:any)=>r.plan_key==='vacation_rentals.premium') ? null :
      Math.max(...paid.rows.map((r:any)=>r.plan_key==='vacation_rentals.growth'?6:3));
    if (max === null) return;
    const result = await db.query(`SELECT COUNT(*)::int AS n FROM properties
      WHERE created_by=$1 AND listing_type='vacation'
      AND status NOT IN ('draft','rejected','deleted','archived') AND ($2::uuid IS NULL OR id<>$2::uuid)`,[userId,excludingId||null]);
    if (Number(result.rows[0]?.n||0)>=max)
      throw new ForbiddenException(`Vacation Rentals plan permits ${max} active listings`);
  }

  private async withVacationSlot<T>(userId:string, excludingId:string|undefined, work:(db:any)=>Promise<T>):Promise<T> {
    return this.db.transaction(async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`vacation-listings:${userId}`]);
      await this.assertVacationCapacity(userId,excludingId,client);
      return work(client);
    });
  }

  async create(
    createPropertyDto: CreatePropertyDto,
    userId: string,
    teamId: string | null,
    userRole?: string,
  ): Promise<Property> {
    const status = createPropertyDto.status || PropertyStatus.DRAFT;
    // Lock teamId to JWT for non-admin; only admin/super_admin can override
    const isAdmin = userRole === "super_admin" || userRole === "admin";
    const resolvedTeamId =
      isAdmin &&
      createPropertyDto.teamId !== undefined &&
      createPropertyDto.teamId !== null
        ? createPropertyDto.teamId
        : teamId;
    if (resolvedTeamId) {
      await this.ensureUserBelongsToTeam(userId, resolvedTeamId);
    }

    const workspace = await this.propertyWorkspace(userId, resolvedTeamId);
    const category =
      createPropertyDto.listingType ?? ListingCategory.MARKETPLACE;
    let insertListingType: string;
    let insertType: string | null;
    if (category === ListingCategory.VACATION) {
      if (createPropertyDto.type != null) {
        throw new BadRequestException(
          "type must not be set for vacation listings",
        );
      }
      insertListingType = ListingCategory.VACATION;
      insertType = null;
    } else {
      if (!createPropertyDto.type) {
        throw new BadRequestException(
          "type (sale or rent) is required for marketplace listings",
        );
      }
      insertListingType = ListingCategory.MARKETPLACE;
      insertType = createPropertyDto.type;
    }

    // Auto-derive max_guests for vacation listings if not provided
    const resolvedMaxGuests =
      createPropertyDto.maxGuests != null
        ? createPropertyDto.maxGuests
        : insertListingType === ListingCategory.VACATION
          ? Math.max(1, (createPropertyDto.bedrooms || 1) * 2)
          : null;

    const cleanAmenities = sanitizeAmenities(createPropertyDto.amenities);

    const inserted = insertListingType === ListingCategory.VACATION &&
      ![PropertyStatus.DRAFT, PropertyStatus.REJECTED].includes(status)
      ? await this.withVacationSlot(userId,undefined,async db => {
    const { rows } = await db.query(
      `INSERT INTO properties (
        title, description, address, city, state, zip_code, price, type, property_type, listing_type, status,
        bedrooms, bathrooms, max_guests, amenities, square_feet, lot_size, year_built, created_by, team_id,
        latitude, longitude, created_at, updated_at, published_at, workspace_instance_id
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16, $17, $18, $19, $20, $21, $22, NOW(), NOW(), $23, $24)
      RETURNING id, title, description, address, city, state, zip_code as "zipCode", price, type, status,
                listing_type as "listingType",
                bedrooms, bathrooms, max_guests as "maxGuests", amenities,
                square_feet as "squareFeet", lot_size as "lotSize", year_built as "yearBuilt",
                created_by as "createdBy", edited_by as "editedBy", team_id as "teamId", zone_id as "zoneId",
                thumbnail_url as "thumbnailUrl", latitude, longitude, luxury_status as "luxuryStatus",
                property_type as "propertyType",
                created_at as "createdAt", updated_at as "updatedAt", published_at as "publishedAt"`,
      [
        createPropertyDto.title,
        createPropertyDto.description || null,
        createPropertyDto.address || null,
        createPropertyDto.city || null,
        createPropertyDto.state || null,
        createPropertyDto.zipCode || null,
        createPropertyDto.price || null,
        insertType,
        createPropertyDto.propertyType ?? null,
        insertListingType,
        status,
        createPropertyDto.bedrooms || null,
        createPropertyDto.bathrooms || null,
        resolvedMaxGuests,
        JSON.stringify(cleanAmenities),
        createPropertyDto.squareFeet || null,
        createPropertyDto.lotSize || null,
        createPropertyDto.yearBuilt || null,
        userId,
        resolvedTeamId,
        createPropertyDto.latitude || null,
        createPropertyDto.longitude || null,
        status === PropertyStatus.PUBLISHED ? new Date() : null,
        workspace,
      ],
    );

    return rows[0];
      })
      : await (async () => {
    const { rows } = await this.db.query(
      `INSERT INTO properties (
        title, description, address, city, state, zip_code, price, type, property_type, listing_type, status,
        bedrooms, bathrooms, max_guests, amenities, square_feet, lot_size, year_built, created_by, team_id,
        latitude, longitude, created_at, updated_at, published_at, workspace_instance_id
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16, $17, $18, $19, $20, $21, $22, NOW(), NOW(), $23, $24)
      RETURNING id, title, description, address, city, state, zip_code as "zipCode", price, type, status,
                listing_type as "listingType",
                bedrooms, bathrooms, max_guests as "maxGuests", amenities,
                square_feet as "squareFeet", lot_size as "lotSize", year_built as "yearBuilt",
                created_by as "createdBy", edited_by as "editedBy", team_id as "teamId", zone_id as "zoneId",
                thumbnail_url as "thumbnailUrl", latitude, longitude,
                property_type as "propertyType",
                created_at as "createdAt", updated_at as "updatedAt", published_at as "publishedAt"`,
      [
        createPropertyDto.title,
        createPropertyDto.description || null,
        createPropertyDto.address || null,
        createPropertyDto.city || null,
        createPropertyDto.state || null,
        createPropertyDto.zipCode || null,
        createPropertyDto.price || null,
        insertType,
        createPropertyDto.propertyType ?? null,
        insertListingType,
        status,
        createPropertyDto.bedrooms || null,
        createPropertyDto.bathrooms || null,
        resolvedMaxGuests,
        JSON.stringify(cleanAmenities),
        createPropertyDto.squareFeet || null,
        createPropertyDto.lotSize || null,
        createPropertyDto.yearBuilt || null,
        userId,
        resolvedTeamId,
        createPropertyDto.latitude || null,
        createPropertyDto.longitude || null,
        status === PropertyStatus.PUBLISHED ? new Date() : null,
        workspace,
      ],
    );

    return rows[0];
      })();
    const rows = [inserted];

    const property = await this.attachThumbnailUrl(rows[0]);

    await this.eventLogger.logPropertyCreated(
      property.id,
      userId,
      resolvedTeamId,
      {
        title: property.title,
        type: property.type,
        status: property.status,
        price: property.price,
      },
    );

    // Fire webhooks (async, never blocks)
    if (resolvedTeamId && (!workspace || (await this.db.query("SELECT 1 FROM workspace_entitlements WHERE team_id=$1 AND id<>$2 LIMIT 1", [resolvedTeamId, workspace])).rows.length === 0)) {
      this.webhooksService.triggerWebhooks("property.created", resolvedTeamId, {
        id: property.id,
        title: property.title,
        type: property.type,
        status: property.status,
        price: property.price,
        address: property.address,
        city: property.city,
      });
    }

    return property;
  }

  async findAll(
    userId: string,
    teamId: string | null,
    filters?: {
      type?: string;
      status?: string;
      search?: string;
      city?: string;
      propertyType?: string;
      minPrice?: number;
      maxPrice?: number;
      agentId?: string;
      teamId?: string;
      aiScore?: string;
    },
    pagination?: { limit?: number; offset?: number },
    userRole?: string,
  ): Promise<{
    items: Property[];
    total: number;
    limit: number;
    offset: number;
  }> {
    const aiScoreSql = `
  LEAST(100,
    (
      CASE
        WHEN p.title IS NOT NULL AND LENGTH(TRIM(p.title)) >= 20 THEN 15
        WHEN p.title IS NOT NULL AND LENGTH(TRIM(p.title)) > 0 THEN 8
        ELSE 0
      END
      +
      CASE
        WHEN p.description IS NOT NULL AND LENGTH(TRIM(p.description)) >= 120 THEN 20
        WHEN p.description IS NOT NULL AND LENGTH(TRIM(p.description)) >= 40 THEN 10
        ELSE 0
      END
      +
      CASE
        WHEN p.thumbnail_url IS NOT NULL AND p.thumbnail_url <> '' THEN 15
        WHEN EXISTS (
          SELECT 1 FROM property_media pm
          WHERE pm.property_id = p.id AND pm.type = 'image'
        ) THEN 12
        ELSE 0
      END
      +
      CASE
        WHEN p.price IS NOT NULL AND p.price > 0 THEN 15
        ELSE 0
      END
      +
      CASE
        WHEN p.address IS NOT NULL AND p.city IS NOT NULL THEN 15
        WHEN p.city IS NOT NULL THEN 8
        ELSE 0
      END
      +
      CASE
        WHEN p.bedrooms IS NOT NULL AND p.bathrooms IS NOT NULL AND p.square_feet IS NOT NULL THEN 10
        WHEN p.bedrooms IS NOT NULL OR p.bathrooms IS NOT NULL OR p.square_feet IS NOT NULL THEN 5
        ELSE 0
      END
      +
      CASE
        WHEN p.status IN ('published', 'approved', 'active') THEN 10
        ELSE 0
      END
    )
  )
`;
    const revenuePotentialSql = `
  CASE
    WHEN p.price IS NULL THEN 0
    WHEN p.type = 'sale' THEN p.price * 0.03
    WHEN p.type = 'rent' THEN p.price
    ELSE 0
  END
`;

    let query = `
  SELECT
    p.id,
    p.title,
    p.description,
    p.address,
    p.city,
    p.state,
    p.zip_code as "zipCode",
    p.price,
    p.type,
    p.status,
    p.bedrooms,
    p.bathrooms,
    p.square_feet as "squareFeet",
    p.lot_size as "lotSize",
    p.year_built as "yearBuilt",
    p.created_by as "createdBy",
    p.edited_by as "editedBy",
    p.team_id as "teamId",
    p.assigned_agent_id as "assignedAgentId",
    p.zone_id as "zoneId",
    p.thumbnail_url as "thumbnailUrl",
    p.latitude,
    p.longitude,
    p.property_type as "propertyType",
    p.listing_type as "listingType",
    p.created_at as "createdAt",
    p.updated_at as "updatedAt",
    p.published_at as "publishedAt",
    creator.name as "createdByName",
    agent.name as "agentName",
    agent.email as "agentEmail",
    t.name as "teamName",
    ${aiScoreSql}::int as "aiScore",
    ROUND((${revenuePotentialSql})::numeric, 2) as "revenuePotential",
    COALESCE(match_stats."matchedLeads", 0)::int as "matchedLeads",
    creator.name as "createdByName",
    agent.name as "agentName",
    agent.email as "agentEmail",
    t.name as "teamName"
  FROM properties p
  LEFT JOIN users creator ON creator.id = p.created_by
  LEFT JOIN users agent ON agent.id = p.assigned_agent_id
  LEFT JOIN teams t ON t.id = p.team_id
  LEFT JOIN LATERAL (
  SELECT COUNT(*)::int as "matchedLeads"
  FROM leads l
  WHERE
    ((l.team_id = p.team_id AND l.workspace_instance_id IS NOT DISTINCT FROM p.workspace_instance_id) OR (l.team_id IS NULL AND p.team_id IS NULL AND l.created_by = p.created_by))
    AND (
      l.property_id = p.id
      OR (
        p.city IS NOT NULL
        AND l.parsed_city IS NOT NULL
        AND LOWER(TRIM(l.parsed_city)) = LOWER(TRIM(p.city))
      )
      OR (
        p.price IS NOT NULL
        AND (l.parsed_budget_min IS NULL OR p.price >= l.parsed_budget_min)
        AND (l.parsed_budget_max IS NULL OR p.price <= l.parsed_budget_max)
      )
    )
) match_stats ON true
`;
    const conditions: string[] = [];
    const params: any[] = [];
    let paramCount = 1;

    const canViewAll =
      userRole === "admin" ||
      userRole === "super_admin" ||
      userRole === "developer";

    if (!canViewAll || teamId) {
      if (teamId) {
        conditions.push(`p.team_id = $${paramCount++}`);
        params.push(teamId);
        conditions.push(`p.workspace_instance_id IS NOT DISTINCT FROM $${paramCount++}::uuid`);
        params.push(await this.propertyWorkspace(userId, teamId));
      } else {
        conditions.push(`p.team_id IS NULL`);
        conditions.push(`p.created_by = $${paramCount++}`);
        params.push(userId);
      }
    }

    if (filters?.type) {
      conditions.push(`p.type = $${paramCount++}`);
      params.push(filters.type);
    }

    if (filters?.status) {
      conditions.push(`p.status = $${paramCount++}`);
      params.push(filters.status);
    }

    // Add text search on address, city, state, title, and description
    if (filters?.search) {
      const searchTerm = `%${filters.search}%`;
      conditions.push(`(
        p.address ILIKE $${paramCount} OR
        p.city ILIKE $${paramCount} OR
        p.state ILIKE $${paramCount} OR
        p.title ILIKE $${paramCount} OR
        p.description ILIKE $${paramCount} OR
        p.zip_code ILIKE $${paramCount} OR
        agent.name ILIKE $${paramCount} OR
        t.name ILIKE $${paramCount}
      )`);
      params.push(searchTerm);
      paramCount++;
    }

    if (filters?.city) {
      conditions.push(`LOWER(TRIM(p.city)) = LOWER(TRIM($${paramCount++}))`);
      params.push(filters.city);
    }

    if (filters?.propertyType) {
      conditions.push(`p.property_type = $${paramCount++}`);
      params.push(filters.propertyType);
    }

    if (filters?.minPrice !== undefined) {
      conditions.push(`p.price >= $${paramCount++}`);
      params.push(filters.minPrice);
    }

    if (filters?.maxPrice !== undefined) {
      conditions.push(`p.price <= $${paramCount++}`);
      params.push(filters.maxPrice);
    }

    if (filters?.agentId) {
      conditions.push(`p.assigned_agent_id = $${paramCount++}`);
      params.push(filters.agentId);
    }

    if (filters?.teamId) {
      conditions.push(`p.team_id = $${paramCount++}`);
      params.push(filters.teamId);
    }
    if (filters?.aiScore === "high") {
      conditions.push(`(${aiScoreSql}) >= 80`);
    }

    if (filters?.aiScore === "medium") {
      conditions.push(`(${aiScoreSql}) >= 50 AND (${aiScoreSql}) < 80`);
    }

    if (filters?.aiScore === "low") {
      conditions.push(`(${aiScoreSql}) < 50`);
    }

    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(" AND ")}`;
    }

    const limit = Math.min(
      Math.max(1, pagination?.limit ?? DEFAULT_PAGE_LIMIT),
      MAX_PAGE_LIMIT,
    );
    const offset = Math.max(0, pagination?.offset ?? 0);

    const { rows: countRows } = await this.db.query(
      `
      SELECT COUNT(*)::int as c
      FROM properties p
      LEFT JOIN users creator ON creator.id = p.created_by
      LEFT JOIN users agent ON agent.id = p.assigned_agent_id
      LEFT JOIN teams t ON t.id = p.team_id
      ${conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : ""}
      `,
      params,
    );
    const total = countRows[0]?.c ?? 0;

    query += ` ORDER BY p.created_at DESC LIMIT $${paramCount++} OFFSET $${paramCount++}`;
    params.push(limit, offset);

    const { rows } = await this.db.query(query, params);
    const items = await this.attachThumbnailUrlList(rows);
    return { items, total, limit, offset };
  }


  async requestLuxury(id: string, userId: string, role: string, teamId: string | null = null) {
    await this.assertPropertyScope(id, userId, teamId);
    const { rows } = await this.db.query(`
      UPDATE properties SET luxury_status='pending', luxury_requested_at=NOW(),
        luxury_reviewed_at=NULL, luxury_reviewed_by=NULL, luxury_review_note=NULL, updated_at=NOW()
      WHERE id=$1 AND (created_by=$2 OR EXISTS
        (SELECT 1 FROM teams t WHERE t.id=properties.team_id AND t.owner_id=$2))
        AND listing_type='marketplace'
        AND LOWER(TRIM(property_type)) IN ('house','villa','condo','condominium','penthouse')
        AND luxury_status IN ('none','rejected')
      RETURNING id, luxury_status AS "luxuryStatus"`, [id, userId]);
    if (!rows.length) throw new BadRequestException('Not eligible, not owned, or already under Luxury review');
    return rows[0];
  }

  /**
   * Homepage collections are selected from the full eligible public inventory,
   * not from the first 100 results of a generic search.
   * No sample/placeholder cards or inferred luxury flags are created.
   */
  async findHomepageCollections(limit = 6) {
    const take = Math.min(Math.max(Number(limit) || 6, 1), 12);
    const { rows } = await this.db.query(`
      SELECT id, title, description, address, city, country, state,
             price, type, status, property_type as "propertyType",
             listing_type as "listingType", bedrooms, bathrooms,
             square_feet as "squareFeet", lot_size as "lotSize",
             thumbnail_url as "thumbnailUrl", luxury_status as "luxuryStatus",
             created_at as "createdAt", published_at as "publishedAt"
      FROM properties p
      WHERE status = 'published'
        AND listing_type = 'marketplace'
        AND type IN ('sale','rent')
        AND LOWER(TRIM(country)) = 'ecuador'
        AND (latitude IS NOT NULL AND longitude IS NOT NULL
          OR EXISTS (SELECT 1 FROM listoqasa_sample_imports si WHERE si.property_id = p.id))
      ORDER BY published_at DESC NULLS LAST, created_at DESC
    `);
    const kind = (p: any) => String(p.propertyType || '').trim().toLowerCase();
    const text = (p: any) => [p.title, p.description].filter(Boolean).join(' ').toLowerCase();
    const residential = (p: any) => /^(house|home|casa|villa|townhouse|duplex|apartment|apartamento|departamento|condo|condominium|penthouse|flat|suite)$/.test(kind(p));
    const land = (p: any) => /land|lot|terreno|terrain|plot|lote/.test(kind(p));
    const commercial = (p: any) => /commercial|office|retail|industrial|warehouse|local|oficina|bodega/.test(kind(p));
    const project = (p: any) => /project|development|construction|proyecto|desarrollo/.test(kind(p)) ||
      /\b(new development|new construction|under construction|en construcci[oó]n|proyecto inmobiliario)\b/.test(text(p));
    // Luxury is an explicit admin-approved designation, never inferred from price or text.
    const luxury = (p: any) => p.luxuryStatus === 'approved' &&
      /^(house|villa|condo|condominium|penthouse)$/.test(kind(p));
    const newestResidential = rows.filter(residential);
    const newestCommercial = rows.filter(commercial);
    const collections: Record<string, any[]> = {
      newListings: newestResidential,
      luxuryHomes: rows.filter(luxury),
      homesForRent: rows.filter((p: any) => p.type === 'rent' && residential(p)),
      landDevelopment: rows.filter((p: any) => land(p) || project(p)),
      commercialProperties: rows.filter(commercial),
      newProjects: rows.filter(project),
    };
    const group = (p: any, section: string) => {
      if (section === 'newListings') return `${kind(p)}:${p.type}`;
      if (section === 'landDevelopment') return project(p) ? 'project' : 'land';
      return kind(p);
    };
    const selected: Record<string, any[]> = {};
    const totals: Record<string, number> = {};
    // Reserve at least five of the six first cards for homes. If there is
    // enough residential inventory, add at most one commercial listing.
    const newListingCandidates = [...newestResidential];
    const recentCommercial = newestCommercial[0];
    if (recentCommercial && newListingCandidates.length >= 5 && take >= 6) {
      // The commercial card is intentionally last, never dominating the row.
      collections.newListings = newListingCandidates;
    }
    for (const [section, candidates] of Object.entries(collections)) {
      totals[section] = candidates.length;
      const buckets = new Map<string, any[]>();
      for (const p of candidates) {
        const key = group(p, section);
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key)!.push(p);
      }
      const chosen: any[] = [];
      while (chosen.length < take && [...buckets.values()].some(b => b.length)) {
        for (const bucket of buckets.values()) {
          if (chosen.length >= take) break;
          const p = bucket.shift();
          if (p) chosen.push(p);
        }
      }
      selected[section] = chosen;
    }
    if (take >= 6 && recentCommercial && selected.newListings.length >= 5) {
      selected.newListings = [...selected.newListings.slice(0, take - 1), recentCommercial];
      totals.newListings = newestResidential.length + newestCommercial.length;
    }
    const unique = [...new Map(Object.values(selected).flat().map((p: any) => [String(p.id), p])).values()];
    const enriched = await this.attachThumbnailUrlList(unique);
    const byId = new Map(enriched.map((p: any) => [String(p.id), p]));
    const result: Record<string, {items: any[]; total: number}> = {};
    for (const [section, candidates] of Object.entries(selected)) {
      result[section] = {
        items: candidates.map((p: any) => {
          const item: any = byId.get(String(p.id)) || p;
          return {...item, price: item.price != null ? Number(item.price) : null};
        }),
        total: totals[section],
      };
    }
    return result;
  }

  async findPublic(
    filters?: {
      location?: DirectoryLocation;
      city?: string;
      propertyType?: string;
      mode?: string;
      search?: string;
      /** If set, must be ecuador (only supported marketplace region) */
      country?: string;
      /** Inclusive; listing price must be >= priceMin when set */
      priceMin?: number;
      /** Inclusive; listing price must be <= priceMax when set */
      priceMax?: number;
      collection?: string;
      sort?: string;
    },
    pagination?: { limit?: number; offset?: number },
  ): Promise<{
    items: Property[];
    total: number;
    limit: number;
    offset: number;
  }> {
    if (filters?.country?.trim()) {
      const c = filters.country.trim().toLowerCase();
      if (c !== "ecuador") {
        throw new BadRequestException(
          "Only country=ecuador is supported for marketplace listings.",
        );
      }
    }

    let query = `SELECT id, title, description, address, city, country, state, zip_code as "zipCode", price, type, type as "listing_type", status,
                        bedrooms, bathrooms, square_feet as "squareFeet", lot_size as "lotSize", year_built as "yearBuilt",
                        created_by as "createdBy", edited_by as "editedBy", team_id as "teamId", zone_id as "zoneId",
                        thumbnail_url as "thumbnailUrl", latitude, longitude,
                        EXISTS (SELECT 1 FROM listoqasa_sample_imports si WHERE si.property_id=properties.id) as "isSample",
                        property_type as "propertyType", listing_type as "listingType",
                        created_at as "createdAt", updated_at as "updatedAt", published_at as "publishedAt"
                 FROM properties`;
    const conditions: string[] = [];
    const params: any[] = [];
    let paramCount = 1;

    // Only published properties
    conditions.push(`status = $${paramCount++}`);
    params.push(PropertyStatus.PUBLISHED);

    // HARD ENFORCEMENT: marketplace only — sale or rent; never vacation
    conditions.push(`listing_type = 'marketplace'`);
    conditions.push(`type IN ('sale', 'rent')`);

    // Marketplace: Ecuador only (query-level; do not rely on frontend)
    conditions.push(`LOWER(TRIM(country)) = $${paramCount++}`);
    params.push("ecuador");

    // Map-ready rows: require coordinates
    conditions.push(`(latitude IS NOT NULL AND longitude IS NOT NULL OR EXISTS (SELECT 1 FROM listoqasa_sample_imports sample WHERE sample.property_id = properties.id))`);

    // Directory filter: exact city match OR scoped neighborhood in address.
    // Never search description/title: those can mention a place without being located there.
    // Parent scoping prevents similarly named neighborhoods in other cities matching.
    if (filters?.location) {
      const loc = filters.location;
      const normalized = (field: string) => `LOWER(TRANSLATE(TRIM(${field}), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'))`;
      const cityField = normalized('city');
      const addressField = normalized('address');
      const stateField = normalized('state');
      const normalizedName = loc.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      // Word boundaries avoid matching "Quito" inside an unrelated longer name.
      const namePattern = `(^|[^[:alnum:]])${normalizedName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^[:alnum:]]|$)`;
      if (loc.parentCity) {
        // A neighborhood stored as `city` must still be scoped to its parent city.
        // Otherwise an identically named neighborhood in another city can leak in.
        // For neighborhood-as-city rows, require the parent in state or address;
        // for parent-city rows, require the exact neighborhood in address.
        const normalizedParent = loc.parentCity.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const parentPattern = `(^|[^[:alnum:]])${normalizedParent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^[:alnum:]]|$)`;
        conditions.push(`((${cityField} = LOWER($${paramCount}) AND (${stateField} = LOWER($${paramCount + 1}) OR ${addressField} ~* $${paramCount + 2})) OR (${cityField} = LOWER($${paramCount + 1}) AND ${addressField} ~* $${paramCount + 3}))`);
        params.push(normalizedName, normalizedParent, parentPattern, namePattern);
        paramCount += 4;
      } else {
        conditions.push(`(${cityField} = LOWER($${paramCount}) OR (${addressField} ~* $${paramCount + 1} AND (${cityField} = LOWER($${paramCount}) OR ${stateField} = LOWER($${paramCount}))))`);
        params.push(normalizedName, namePattern);
        paramCount += 2;
      }
    }
    // Structured filters (exact match, case-insensitive for city and propertyType)
    if (filters?.city?.trim()) {
      conditions.push(`LOWER(TRIM(city)) = LOWER(TRIM($${paramCount++}))`);
      params.push(filters.city.trim());
    }
    if (filters?.propertyType?.trim()) {
      const pt = filters.propertyType.trim().toLowerCase();
      if (PROPERTY_TYPE_VALUES.includes(pt as any)) {
        if (pt === "commercial") {
          conditions.push(`LOWER(TRIM(property_type)) IN ('commercial','office','retail','warehouse','industrial')`);
        } else {
          conditions.push(`LOWER(TRIM(property_type)) = $${paramCount++}`);
          params.push(pt);
        }
      }
    }
    const modeRaw = filters?.mode?.trim()?.toLowerCase();
    const modeNorm = modeRaw === "buy" ? "sale" : modeRaw;
    if (modeNorm === "sale" || modeNorm === "rent") {
      conditions.push(`type = $${paramCount++}`);
      params.push(modeNorm);
    }

    if (filters?.priceMin != null && Number.isFinite(filters.priceMin)) {
      conditions.push(`price IS NOT NULL AND price >= $${paramCount++}`);
      params.push(filters.priceMin);
    }
    if (filters?.priceMax != null && Number.isFinite(filters.priceMax)) {
      conditions.push(`price IS NOT NULL AND price <= $${paramCount++}`);
      params.push(filters.priceMax);
    }

    if (filters?.collection === 'luxury') {
      conditions.push(`luxury_status = 'approved'`);
      conditions.push(`LOWER(TRIM(property_type)) IN ('house','villa','condo','condominium','penthouse')`);
    }

    // Optional text search (backward compatible)
    if (filters?.search?.trim()) {
      const searchTerm = `%${filters.search.trim()}%`;
      conditions.push(`(
        address ILIKE $${paramCount} OR
        city ILIKE $${paramCount} OR
        state ILIKE $${paramCount} OR
        title ILIKE $${paramCount} OR
        description ILIKE $${paramCount} OR
        zip_code ILIKE $${paramCount}
      )`);
      params.push(searchTerm);
      paramCount++;
    }

    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(" AND ")}`;
    }

    const limit = Math.min(
      Math.max(1, pagination?.limit ?? DEFAULT_PAGE_LIMIT),
      MAX_PAGE_LIMIT,
    );
    const offset = Math.max(0, pagination?.offset ?? 0);

    const { rows: countRows } = await this.db.query(
      `SELECT COUNT(*)::int as c FROM properties${conditions.length > 0 ? ` WHERE ${conditions.join(" AND ")}` : ""}`,
      params,
    );
    const total = countRows[0]?.c ?? 0;

    // Sort in SQL before pagination so every page uses one consistent order.
    const orderBy = filters?.sort === 'price-low'
      ? 'price ASC NULLS LAST, published_at DESC, id DESC'
      : filters?.sort === 'price-high'
        ? 'price DESC NULLS LAST, published_at DESC, id DESC'
        : 'published_at DESC NULLS LAST, created_at DESC, id DESC';
    query += ` ORDER BY ${orderBy} LIMIT $${paramCount++} OFFSET $${paramCount++}`;
    params.push(limit, offset);

    const { rows } = await this.db.query(query, params);
    const withThumbs = await this.attachThumbnailUrlList(rows);
    const items = withThumbs.map((row: any) => ({
      ...row,
      // Map consumers expect numeric values.
      price: row.price != null ? Number(row.price) : null,
      latitude: row.latitude != null ? Number(row.latitude) : null,
      longitude: row.longitude != null ? Number(row.longitude) : null,
      // Compatibility for integrations expecting listing_type as sale|rent.
      listing_type: row.type ?? null,
    }));
    return { items, total, limit, offset };
  }

  async findByBbox(
    userId: string,
    teamId: string | null,
    bbox: { west: number; south: number; east: number; north: number },
    filters?: { type?: string; status?: string; search?: string },
  ): Promise<Property[]> {
    let query = `SELECT id, title, description, address, city, state, zip_code as "zipCode", price, type, status,
                        bedrooms, bathrooms, square_feet as "squareFeet", lot_size as "lotSize", year_built as "yearBuilt",
                        created_by as "createdBy", edited_by as "editedBy", team_id as "teamId", zone_id as "zoneId",
                        thumbnail_url as "thumbnailUrl", latitude, longitude,
                        property_type as "propertyType", listing_type as "listingType",
                        created_at as "createdAt", updated_at as "updatedAt", published_at as "publishedAt"
                 FROM properties`;
    const conditions: string[] = [];
    const params: any[] = [];
    let paramCount = 1;

    if (teamId) {
      conditions.push(`team_id = $${paramCount++}`);
      params.push(teamId);
      conditions.push(`workspace_instance_id IS NOT DISTINCT FROM $${paramCount++}::uuid`);
      params.push(await this.propertyWorkspace(userId, teamId));
    } else {
      conditions.push(`team_id IS NULL`);
      conditions.push(`created_by = $${paramCount++}`);
      params.push(userId);
    }

    // Bounding box filter - only properties with coordinates within the bbox
    conditions.push(`latitude IS NOT NULL`);
    conditions.push(`longitude IS NOT NULL`);
    conditions.push(`latitude >= $${paramCount++}`);
    params.push(bbox.south);
    conditions.push(`latitude <= $${paramCount++}`);
    params.push(bbox.north);
    conditions.push(`longitude >= $${paramCount++}`);
    params.push(bbox.west);
    conditions.push(`longitude <= $${paramCount++}`);
    params.push(bbox.east);

    if (filters?.type) {
      conditions.push(`type = $${paramCount++}`);
      params.push(filters.type);
    }

    if (filters?.status) {
      conditions.push(`status = $${paramCount++}`);
      params.push(filters.status);
    }

    // Add text search on address, city, state, title, and description
    if (filters?.search) {
      const searchTerm = `%${filters.search}%`;
      conditions.push(`(
        address ILIKE $${paramCount} OR
        city ILIKE $${paramCount} OR
        state ILIKE $${paramCount} OR
        title ILIKE $${paramCount} OR
        description ILIKE $${paramCount} OR
        zip_code ILIKE $${paramCount}
      )`);
      params.push(searchTerm);
      paramCount++;
    }

    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(" AND ")}`;
    }

    query += ` ORDER BY created_at DESC`;

    const { rows } = await this.db.query(query, params);
    return this.attachThumbnailUrlList(rows);
  }

  async findById(id: string): Promise<Property | null> {
    const { rows } = await this.db.query(
      `SELECT p.id, p.title, p.description, p.address, p.city, p.country, p.state,
              p.zip_code as "zipCode", p.price, p.type, p.status,
              p.listing_type as "listingType",
              COALESCE(p.origin, 'platform') as origin,
              p.bedrooms, p.bathrooms, p.max_guests as "maxGuests", p.amenities,
              p.square_feet as "squareFeet", p.lot_size as "lotSize", p.year_built as "yearBuilt",
              p.created_by as "createdBy", p.edited_by as "editedBy", p.team_id as "teamId", p.zone_id as "zoneId",
              p.thumbnail_url as "thumbnailUrl", p.latitude, p.longitude,
              EXISTS (SELECT 1 FROM listoqasa_sample_imports si WHERE si.property_id=p.id) as "isSample",
              p.property_type as "propertyType",
              p.reviewed_by as "reviewedBy", p.reviewed_at as "reviewedAt", p.rejection_reason as "rejectionReason",
              p.created_at as "createdAt", p.updated_at as "updatedAt", p.published_at as "publishedAt",
              COALESCE(r.rating_avg, 0)::float as "ratingAvg",
              COALESCE(r.rating_count, 0)::int as "ratingCount"
       FROM properties p
       LEFT JOIN (
         SELECT property_id, AVG(rating)::numeric(2,1) as rating_avg, COUNT(*)::int as rating_count
         FROM property_reviews GROUP BY property_id
       ) r ON r.property_id = p.id
       WHERE p.id = $1`,
      [id],
    );
    if (!rows[0]) return null;
    return this.attachThumbnailUrl(rows[0]);
  }

  async findAuthorized(id: string, userId: string, teamId: string | null, role?: string): Promise<Property | null> {
    if (!["admin", "super_admin"].includes(role || "")) await this.assertPropertyScope(id, userId, teamId);
    return this.findById(id);
  }

  async update(
    id: string,
    updatePropertyDto: UpdatePropertyDto,
    userId: string,
    teamId: string | null,
  ): Promise<Property> {
    const property = await this.findById(id);
    if (!property) {
      throw new NotFoundException("Property not found");
    }

    await this.assertPropertyScope(id, userId, teamId);

    // Check permissions: user must be creator or team member
    const isCreator = String(property.createdBy) === String(userId);
    const isTeamMember =
      property.teamId && teamId && String(property.teamId) === String(teamId);

    if (!isCreator && !isTeamMember) {
      throw new ForbiddenException(
        "You do not have permission to update this property",
      );
    }

    if (updatePropertyDto.teamId !== undefined && (updatePropertyDto.teamId || null) !== (property.teamId || null)) {
      throw new ForbiddenException("Property account reassignment requires a dedicated migration");
    }

    const curListingType =
      (property as Property & { listingType?: string }).listingType ??
      ListingCategory.MARKETPLACE;
    const nextListingType =
      updatePropertyDto.listingType !== undefined
        ? updatePropertyDto.listingType
        : curListingType;
    const nextType =
      updatePropertyDto.type !== undefined
        ? updatePropertyDto.type
        : property.type;

    if (nextListingType === ListingCategory.VACATION) {
      if (
        updatePropertyDto.type !== undefined &&
        updatePropertyDto.type !== null
      ) {
        throw new BadRequestException(
          "type must not be set for vacation listings",
        );
      }
    } else if (nextListingType === ListingCategory.MARKETPLACE) {
      if (!nextType) {
        throw new BadRequestException(
          "type (sale or rent) is required for marketplace listings",
        );
      }
    }

    const resultingStatus = updatePropertyDto.status ?? property.status;
    const oldStatus = property.status;
    const wasPublished = property.status === PropertyStatus.PUBLISHED;

    const updates: string[] = [];
    const values: any[] = [];
    let paramCount = 1;

    if (updatePropertyDto.title !== undefined) {
      updates.push(`title = $${paramCount++}`);
      values.push(updatePropertyDto.title);
    }
    if (updatePropertyDto.description !== undefined) {
      updates.push(`description = $${paramCount++}`);
      values.push(updatePropertyDto.description);
    }
    if (updatePropertyDto.address !== undefined) {
      updates.push(`address = $${paramCount++}`);
      values.push(updatePropertyDto.address);
    }
    if (updatePropertyDto.city !== undefined) {
      updates.push(`city = $${paramCount++}`);
      values.push(updatePropertyDto.city);
    }
    if (updatePropertyDto.state !== undefined) {
      updates.push(`state = $${paramCount++}`);
      values.push(updatePropertyDto.state);
    }
    if (updatePropertyDto.zipCode !== undefined) {
      updates.push(`zip_code = $${paramCount++}`);
      values.push(updatePropertyDto.zipCode);
    }
    if (updatePropertyDto.price !== undefined) {
      updates.push(`price = $${paramCount++}`);
      values.push(updatePropertyDto.price);
    }
    if (updatePropertyDto.listingType !== undefined) {
      updates.push(`listing_type = $${paramCount++}`);
      values.push(updatePropertyDto.listingType);
      if (updatePropertyDto.listingType === ListingCategory.VACATION) {
        updates.push(`type = NULL`);
      }
    }
    if (
      updatePropertyDto.type !== undefined &&
      nextListingType !== ListingCategory.VACATION
    ) {
      updates.push(`type = $${paramCount++}`);
      values.push(updatePropertyDto.type);
    }
    if (updatePropertyDto.propertyType !== undefined) {
      updates.push(`property_type = $${paramCount++}`);
      values.push(updatePropertyDto.propertyType);
    }
    if (updatePropertyDto.status !== undefined) {
      updates.push(`status = $${paramCount++}`);
      values.push(updatePropertyDto.status);

      // Set published_at when status changes to published
      if (
        updatePropertyDto.status === PropertyStatus.PUBLISHED &&
        property.status !== PropertyStatus.PUBLISHED
      ) {
        updates.push(`published_at = NOW()`);
      }
    }
    if (updatePropertyDto.bedrooms !== undefined) {
      updates.push(`bedrooms = $${paramCount++}`);
      values.push(updatePropertyDto.bedrooms);
    }
    if (updatePropertyDto.bathrooms !== undefined) {
      updates.push(`bathrooms = $${paramCount++}`);
      values.push(updatePropertyDto.bathrooms);
    }
    if ((updatePropertyDto as any).maxGuests !== undefined) {
      updates.push(`max_guests = $${paramCount++}`);
      values.push((updatePropertyDto as any).maxGuests);
    }
    if (updatePropertyDto.amenities !== undefined) {
      updates.push(`amenities = $${paramCount++}::jsonb`);
      values.push(
        JSON.stringify(sanitizeAmenities(updatePropertyDto.amenities)),
      );
    }
    if (updatePropertyDto.squareFeet !== undefined) {
      updates.push(`square_feet = $${paramCount++}`);
      values.push(updatePropertyDto.squareFeet);
    }
    if (updatePropertyDto.lotSize !== undefined) {
      updates.push(`lot_size = $${paramCount++}`);
      values.push(updatePropertyDto.lotSize);
    }
    if (updatePropertyDto.yearBuilt !== undefined) {
      updates.push(`year_built = $${paramCount++}`);
      values.push(updatePropertyDto.yearBuilt);
    }
    if (updatePropertyDto.latitude !== undefined) {
      updates.push(`latitude = $${paramCount++}`);
      values.push(updatePropertyDto.latitude);
    }
    if (updatePropertyDto.longitude !== undefined) {
      updates.push(`longitude = $${paramCount++}`);
      values.push(updatePropertyDto.longitude);
    }
    if (updatePropertyDto.teamId !== undefined) {
      updates.push(`team_id = $${paramCount++}`);
      values.push(updatePropertyDto.teamId);
    }
    if (updatePropertyDto.thumbnailUrl !== undefined) {
      updates.push(`thumbnail_url = $${paramCount++}`);
      values.push(updatePropertyDto.thumbnailUrl);
    }

    if (updates.length === 0) {
      return (await this.attachThumbnailUrl(property as any)) as Property;
    }

    // Track who edited the property
    updates.push(`edited_by = $${paramCount++}`);
    values.push(userId);
    updates.push(`updated_at = NOW()`);
    values.push(id);

    const needsVacationSlot = nextListingType === ListingCategory.VACATION &&
      ![PropertyStatus.DRAFT, PropertyStatus.REJECTED].includes(resultingStatus) &&
      ([PropertyStatus.DRAFT, PropertyStatus.REJECTED].includes(property.status) || curListingType !== ListingCategory.VACATION);
    const updateResult = needsVacationSlot
      ? await this.withVacationSlot(userId,id,async db => {
    return await db.query(
      `UPDATE properties SET ${updates.join(", ")} WHERE id = $${paramCount}
       RETURNING id, title, description, address, city, country, state, zip_code as "zipCode", price, type, status,
                 listing_type as "listingType",
                 bedrooms, bathrooms, max_guests as "maxGuests", amenities,
                 square_feet as "squareFeet", lot_size as "lotSize", year_built as "yearBuilt",
                 created_by as "createdBy", edited_by as "editedBy", team_id as "teamId", zone_id as "zoneId",
                 thumbnail_url as "thumbnailUrl", latitude, longitude,
                 property_type as "propertyType",
                 created_at as "createdAt", updated_at as "updatedAt", published_at as "publishedAt"`,
      values,
    );

      })
      : await (async () => {
    return await this.db.query(
      `UPDATE properties SET ${updates.join(", ")} WHERE id = $${paramCount}
       RETURNING id, title, description, address, city, country, state, zip_code as "zipCode", price, type, status,
                 listing_type as "listingType",
                 bedrooms, bathrooms, max_guests as "maxGuests", amenities,
                 square_feet as "squareFeet", lot_size as "lotSize", year_built as "yearBuilt",
                 created_by as "createdBy", edited_by as "editedBy", team_id as "teamId", zone_id as "zoneId",
                 thumbnail_url as "thumbnailUrl", latitude, longitude,
                 property_type as "propertyType",
                 created_at as "createdAt", updated_at as "updatedAt", published_at as "publishedAt"`,
      values,
    );

      })();
    const rows = updateResult.rows;
    const updatedProperty = await this.attachThumbnailUrl(rows[0]);

    // Log status change if status was updated
    if (
      updatePropertyDto.status !== undefined &&
      updatePropertyDto.status !== oldStatus
    ) {
      await this.eventLogger.logPropertyStatusChanged(
        updatedProperty.id,
        userId,
        teamId,
        oldStatus,
        updatePropertyDto.status,
      );

      // Log publish event if status changed to published
      if (
        updatePropertyDto.status === PropertyStatus.PUBLISHED &&
        !wasPublished
      ) {
        await this.eventLogger.logPropertyPublished(
          updatedProperty.id,
          userId,
          teamId,
        );
      }
    }

    return updatedProperty as Property;
  }

  async publish(
    id: string,
    userId: string,
    teamId: string | null,
  ): Promise<Property> {
    const property = await this.findById(id);
    if (!property) {
      throw new NotFoundException("Property not found");
    }

    const result = await this.update(
      id,
      { status: PropertyStatus.PUBLISHED },
      userId,
      teamId,
    );

    // Log publish event (update method already logs status change, but we also want explicit publish event)
    if (property.status !== PropertyStatus.PUBLISHED) {
      await this.eventLogger.logPropertyPublished(result.id, userId, teamId);
    }

    return result;
  }

  async delete(
    id: string,
    userId: string,
    teamId: string | null,
    userRole?: string,
  ): Promise<void> {
    const property = await this.findById(id);
    if (!property) {
      throw new NotFoundException("Property not found");
    }

    await this.assertPropertyScope(id, userId, teamId);

    // Authorization: admin/super_admin OR creator OR team member (matches update scope)
    const isAdmin = userRole === "super_admin" || userRole === "admin";
    const isCreator = String(property.createdBy) === String(userId);
    const isTeamMember =
      property.teamId && teamId && String(property.teamId) === String(teamId);
    if (!isAdmin && !isCreator && !isTeamMember) {
      throw new ForbiddenException(
        "You do not have permission to delete this property",
      );
    }

    // Fetch media URLs (after auth pass)
    const { rows: mediaRows } = await this.db.query(
      `SELECT url FROM property_media WHERE property_id = $1`,
      [id],
    );
    const urls = mediaRows.map((r: { url: string }) => r.url);

    // 1. S3 deletes first — throw on failure so property is NOT deleted
    if (urls.length > 0) {
      await this.storageService.deleteS3ObjectsByUrls(urls);
    }

    // 2. Transaction: stored_files + property (atomic)
    const client = await this.db.getClient();
    try {
      await client.query("BEGIN");
      if (urls.length > 0) {
        await client.query(
          `DELETE FROM stored_files WHERE url = ANY($1::text[])`,
          [urls],
        );
      }
      await client.query("DELETE FROM properties WHERE id = $1", [id]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async addMedia(
    propertyId: string,
    url: string,
    type: "image" | "video" | "document" = "image",
    isPrimary: boolean = false,
    userId: string,
    teamId: string | null,
  ): Promise<PropertyMedia> {
    // Verify property exists and user has permission
    const property = await this.findById(propertyId);
    if (!property) {
      throw new NotFoundException("Property not found");
    }

    await this.assertPropertyScope(propertyId, userId, teamId);

    // Check permissions: user must be creator or team member
    const isCreator = String(property.createdBy) === String(userId);
    const isTeamMember =
      property.teamId && teamId && String(property.teamId) === String(teamId);

    if (!isCreator && !isTeamMember) {
      throw new ForbiddenException(
        "You do not have permission to add media to this property",
      );
    }

    if (type === "image") {
      const { rows: countRows } = await this.db.query(
        `SELECT COUNT(*) as c FROM property_media WHERE property_id = $1 AND type = 'image'`,
        [propertyId],
      );
      const count = parseInt(countRows[0]?.c ?? "0", 10);
      if (count >= MAX_IMAGES_PER_PROPERTY) {
        throw new BadRequestException(
          `Maximum ${MAX_IMAGES_PER_PROPERTY} images per property. Cannot add more.`,
        );
      }
    }

    // If this is primary, unset other primary media (race: unique index may still reject)
    if (isPrimary) {
      await this.db.query(
        `UPDATE property_media SET is_primary = false WHERE property_id = $1`,
        [propertyId],
      );
    }

    try {
      const { rows } = await this.db.query(
        `INSERT INTO property_media (property_id, url, type, is_primary, display_order, created_at)
         VALUES ($1, $2, $3, $4, (SELECT COALESCE(MAX(display_order), 0) + 1 FROM property_media WHERE property_id = $1), NOW())
         RETURNING id, property_id as "propertyId", url, type, is_primary as "isPrimary", display_order as "displayOrder", created_at as "createdAt"`,
        [propertyId, url, type, isPrimary],
      );
      return rows[0];
    } catch (err: any) {
      if (err.code === "23505") {
        throw new BadRequestException(
          "Another image was set as primary. Please try again.",
        );
      }
      throw err;
    }
  }

  async getMedia(propertyId: string): Promise<PropertyMedia[]> {
    const { rows } = await this.db.query(
      `SELECT id, property_id as "propertyId", url, type, is_primary as "isPrimary", display_order as "displayOrder", created_at as "createdAt"
       FROM property_media
       WHERE property_id = $1
       ORDER BY is_primary DESC, display_order ASC`,
      [propertyId],
    );
    return rows;
  }

  async updateMedia(
    mediaId: string,
    updateData: { isPrimary?: boolean; displayOrder?: number },
    userId: string,
    teamId: string | null,
  ): Promise<PropertyMedia> {
    // Get media to find property
    const { rows } = await this.db.query(
      `SELECT pm.*, p.created_by as "propertyCreatedBy", p.team_id as "propertyTeamId"
       FROM property_media pm
       JOIN properties p ON p.id = pm.property_id
       WHERE pm.id = $1`,
      [mediaId],
    );

    if (rows.length === 0) {
      throw new NotFoundException("Media not found");
    }

    const media = rows[0];
    await this.assertPropertyScope(media.property_id, userId, teamId);

    // Check permissions: user must be creator or team member
    const isCreator = String(media.propertyCreatedBy) === String(userId);
    const isTeamMember =
      media.propertyTeamId &&
      teamId &&
      String(media.propertyTeamId) === String(teamId);

    if (!isCreator && !isTeamMember) {
      throw new ForbiddenException(
        "You do not have permission to update this media",
      );
    }

    const updates: string[] = [];
    const values: any[] = [];
    let paramCount = 1;

    if (updateData.isPrimary !== undefined) {
      updates.push(`is_primary = $${paramCount++}`);
      values.push(updateData.isPrimary);

      // If setting as primary, unset other primary media for this property
      if (updateData.isPrimary) {
        await this.db.query(
          `UPDATE property_media SET is_primary = false WHERE property_id = (SELECT property_id FROM property_media WHERE id = $1) AND id != $1`,
          [mediaId],
        );
      }
    }

    if (updateData.displayOrder !== undefined) {
      updates.push(`display_order = $${paramCount++}`);
      values.push(updateData.displayOrder);
    }

    if (updates.length === 0) {
      return {
        id: media.id,
        propertyId: media.property_id,
        url: media.url,
        type: media.type,
        isPrimary: media.is_primary,
        displayOrder: media.display_order,
        createdAt: media.created_at,
      };
    }

    values.push(mediaId);

    try {
      const { rows: updatedRows } = await this.db.query(
        `UPDATE property_media SET ${updates.join(", ")} WHERE id = $${paramCount}
         RETURNING id, property_id as "propertyId", url, type, is_primary as "isPrimary", display_order as "displayOrder", created_at as "createdAt"`,
        values,
      );
      return updatedRows[0];
    } catch (err: any) {
      if (err.code === "23505") {
        throw new BadRequestException(
          "Another image was set as primary. Please try again.",
        );
      }
      throw err;
    }
  }

  async deleteMedia(
    mediaId: string,
    userId: string,
    teamId: string | null,
  ): Promise<void> {
    // Get media to find property and check permissions
    const { rows } = await this.db.query(
      `SELECT pm.*, p.created_by as "propertyCreatedBy", p.team_id as "propertyTeamId"
       FROM property_media pm
       JOIN properties p ON p.id = pm.property_id
       WHERE pm.id = $1`,
      [mediaId],
    );

    if (rows.length === 0) {
      throw new NotFoundException("Media not found");
    }

    const media = rows[0];
    await this.assertPropertyScope(media.property_id, userId, teamId);

    // Check permissions: user must be creator or team member
    const isCreator = String(media.propertyCreatedBy) === String(userId);
    const isTeamMember =
      media.propertyTeamId &&
      teamId &&
      String(media.propertyTeamId) === String(teamId);

    if (!isCreator && !isTeamMember) {
      throw new ForbiddenException(
        "You do not have permission to delete this media",
      );
    }

    // Delete S3 object and stored_files record before removing property_media
    await this.storageService.deleteFileByUrl(media.url);

    await this.db.query("DELETE FROM property_media WHERE id = $1", [mediaId]);
  }

  async getDashboard(
    userId: string,
    teamId: string | null,
    range = "all",
    userRole?: string,
  ) {
    const scope = await this.getScope(userId, teamId, userRole);
    const period = this.getPropertiesPeriodSql(range);

    const summary = await this.getPropertiesDashboardSummary(scope, period);

    const totalProperties = Number(summary.currentTotalProperties || 0);
    const previousTotalProperties = Number(
      summary.previousTotalProperties || 0,
    );

    const activeListings = Number(summary.currentActiveListings || 0);
    const previousActiveListings = Number(summary.previousActiveListings || 0);

    const totalValue = Number(summary.currentTotalValue || 0);
    const previousTotalValue = Number(summary.previousTotalValue || 0);

    const draftListings = Number(summary.currentDraftListings || 0);
    const underReviewListings = Number(summary.currentUnderReviewListings || 0);
    const inactiveListings = Number(summary.currentInactiveListings || 0);

    const conversionRate = totalProperties
      ? Math.round((activeListings / totalProperties) * 1000) / 10
      : 0;

    const previousConversionRate = previousTotalProperties
      ? Math.round((previousActiveListings / previousTotalProperties) * 1000) /
        10
      : 0;

    const totalTrend = this.getTrend(
      totalProperties,
      previousTotalProperties,
      period.trendLabel,
    );

    const activeTrend = this.getTrend(
      activeListings,
      previousActiveListings,
      period.trendLabel,
    );

    const valueTrend = this.getTrend(
      totalValue,
      previousTotalValue,
      period.trendLabel,
      true,
      1000,
    );

    const conversionTrend = this.getTrend(
      conversionRate,
      previousConversionRate,
      period.trendLabel,
    );

    const { rows: matchedLeadRows } = await this.db.query(
      `
  SELECT
    l.id,
    l.name,
    COALESCE(l.parsed_city, '') as location,
    l.parsed_budget_min as "budgetMin",
    l.parsed_budget_max as "budgetMax",
    COUNT(p.id)::int as count
  FROM leads l
  LEFT JOIN properties p
    ON (
      (p.team_id = l.team_id AND p.workspace_instance_id IS NOT DISTINCT FROM l.workspace_instance_id)
      OR (p.team_id IS NULL AND l.team_id IS NULL AND p.created_by = l.created_by)
    )
    AND (
      l.property_id = p.id
      OR (
        p.city IS NOT NULL
        AND l.parsed_city IS NOT NULL
        AND LOWER(TRIM(p.city)) = LOWER(TRIM(l.parsed_city))
      )
      OR (
        p.price IS NOT NULL
        AND (l.parsed_budget_min IS NULL OR p.price >= l.parsed_budget_min)
        AND (l.parsed_budget_max IS NULL OR p.price <= l.parsed_budget_max)
      )
    )
  WHERE ${scope.where.replaceAll("team_id", "l.team_id").replaceAll("created_by", "l.created_by").replaceAll("workspace_instance_id", "l.workspace_instance_id")}
  GROUP BY l.id
  HAVING COUNT(p.id) > 0
  ORDER BY count DESC, l.created_at DESC
  LIMIT 5
  `,
      scope.params,
    );

    const multi = teamId && (await this.db.query("SELECT 1 FROM workspace_entitlements WHERE team_id=$1 OFFSET 1 LIMIT 1", [teamId])).rows.length > 0;
    const workspace = multi ? { buyers: [], sellers: [], showings: [], offers: [], transactions: [], documents: [], commissions: [], commissionSummary: { grossCommission: 0, agentSplit: 0, brokerage: 0, pendingPayout: 0, paid: 0 }, unavailable: true } : await this.getRealEstateWorkspaceData(userId, teamId, userRole);

    return {
      range: period.range,
      rangeLabel: period.label,

      totalProperties: {
        value: totalProperties,
        trend: totalTrend,
      },

      activeListings: {
        value: activeListings,
        trend: activeTrend,
      },

      totalValue: {
        value: totalValue,
        trend: valueTrend,
      },

      hotProperties: {
        value: 0,
        trend: {
          direction: "flat",
          icon: "→",
          value: 0,
          text: "→ 0% coming soon",
          className: "text-slate",
        },
      },

      aiOptimized: {
        value: 0,
        trend: {
          direction: "flat",
          icon: "→",
          value: 0,
          text: "→ 0% coming soon",
          className: "text-slate",
        },
      },

      conversionRate: {
        value: conversionRate,
        trend: conversionTrend,
      },

      inventoryHealth: {
        total: totalProperties,
        active: activeListings,
        draft: draftListings,
        underReview: underReviewListings,
        inactive: inactiveListings,
        inventoryScore: totalProperties
          ? Math.round((activeListings / totalProperties) * 100)
          : 0,
      },
      matchedLeads: matchedLeadRows.map((lead) => ({
        id: lead.id,
        name: lead.name,
        location: lead.location || "Unknown location",
        budget:
          lead.budgetMin || lead.budgetMax
            ? `$${Number(lead.budgetMin || 0).toLocaleString()} - $${Number(lead.budgetMax || 0).toLocaleString()}`
            : "No budget",
        count: Number(lead.count || 0),
      })),

      // Full Real Estate Workspace data. These arrays are tenant scoped and
      // intentionally return [] when no records exist; the frontend must never
      // invent sample records. Buyers/sellers reuse existing CRM data.
      workspace,
    };
  }

  private async getScope(userId: string, teamId?: string | null, userRole?: string) {
    const canViewAll =
      userRole === "admin" ||
      userRole === "super_admin" ||
      userRole === "developer";

    if (canViewAll && !teamId) {
      return {
        where: `TRUE`,
        params: [],
      };
    }

    const params: any[] = [];

    if (teamId) {
      params.push(teamId);
      params.push(await this.propertyWorkspace(userId, teamId));
      return { where: `team_id = $1 AND workspace_instance_id IS NOT DISTINCT FROM $2::uuid`, params };
    }

    params.push(userId);
    return { where: `team_id IS NULL AND created_by = $1`, params };
  }

  private calcGrowth(current: number, previous: number) {
    if (!previous && current > 0) return 100;
    if (!previous) return 0;

    return Math.round(((current - previous) / previous) * 100);
  }

  private getTrend(
    current: number,
    previous: number,
    compareLabel: string,
    positiveGood = true,
    minPreviousForPercent = 1,
  ) {
    if (previous < minPreviousForPercent && current > 0) {
      return {
        direction: "up",
        icon: "↑",
        value: null,
        compareLabel,
        text: "New this period",
        className: positiveGood ? "text-green" : "text-red",
      };
    }

    if (current > previous) {
      const value = Math.abs(this.calcGrowth(current, previous));

      return {
        direction: "up",
        icon: "↑",
        value,
        compareLabel,
        text: `↑ ${value}% ${compareLabel}`,
        className: positiveGood ? "text-green" : "text-red",
      };
    }

    if (current < previous) {
      const value = Math.abs(this.calcGrowth(current, previous));

      return {
        direction: "down",
        icon: "↓",
        value,
        compareLabel,
        text: `↓ ${value}% ${compareLabel}`,
        className: positiveGood ? "text-red" : "text-green",
      };
    }

    return {
      direction: "flat",
      icon: "→",
      value: 0,
      compareLabel,
      text: `→ 0% ${compareLabel}`,
      className: "text-slate",
    };
  }

  private getPropertiesPeriodSql(range = "all") {
    switch (range) {
      case "today":
        return {
          range: "today",
          label: "Today",
          currentWhere: `created_at >= date_trunc('day', NOW())`,
          previousWhere: `
          created_at >= date_trunc('day', NOW() - interval '1 day')
          AND created_at < date_trunc('day', NOW())
        `,
          trendLabel: "vs yesterday",
        };

      case "last_7_days":
        return {
          range: "last_7_days",
          label: "Last 7 days",
          currentWhere: `created_at >= NOW() - interval '7 days'`,
          previousWhere: `
          created_at >= NOW() - interval '14 days'
          AND created_at < NOW() - interval '7 days'
        `,
          trendLabel: "vs previous 7 days",
        };

      case "last_30_days":
        return {
          range: "last_30_days",
          label: "Last 30 days",
          currentWhere: `created_at >= NOW() - interval '30 days'`,
          previousWhere: `
          created_at >= NOW() - interval '60 days'
          AND created_at < NOW() - interval '30 days'
        `,
          trendLabel: "vs previous 30 days",
        };

      case "this_month":
        return {
          range: "this_month",
          label: "This month",
          currentWhere: `created_at >= date_trunc('month', NOW())`,
          previousWhere: `
          created_at >= date_trunc('month', NOW() - interval '1 month')
          AND created_at < date_trunc('month', NOW())
        `,
          trendLabel: "vs last month",
        };

      case "all":
      default:
        return {
          range: "all",
          label: "All time",
          currentWhere: `TRUE`,
          previousWhere: `FALSE`,
          trendLabel: "all time",
        };
    }
  }

  private async getPropertiesDashboardSummary(
    scope: { where: string; params: any[] },
    period: any,
  ) {
    const { rows } = await this.db.query(
      `
    WITH scoped_properties AS (
      SELECT *
      FROM properties
      WHERE ${scope.where}
    ),
    current_period AS (
      SELECT *
      FROM scoped_properties
      WHERE ${period.currentWhere}
    ),
    previous_period AS (
      SELECT *
      FROM scoped_properties
      WHERE ${period.previousWhere}
    )
    SELECT
      (
        SELECT COUNT(*)::int
        FROM current_period
      ) AS "currentTotalProperties",

      (
        SELECT COUNT(*)::int
        FROM previous_period
      ) AS "previousTotalProperties",

      (
        SELECT COUNT(*)::int
        FROM current_period
        WHERE status = 'published'
      ) AS "currentActiveListings",

      (
        SELECT COUNT(*)::int
        FROM previous_period
        WHERE status = 'published'
      ) AS "previousActiveListings",

      (
        SELECT COALESCE(SUM(price), 0)::numeric
        FROM current_period
      ) AS "currentTotalValue",

      (
        SELECT COALESCE(SUM(price), 0)::numeric
        FROM previous_period
      ) AS "previousTotalValue",

      (
        SELECT COUNT(*)::int
        FROM current_period
        WHERE status = 'draft'
      ) AS "currentDraftListings",

      (
        SELECT COUNT(*)::int
        FROM current_period
        WHERE status = 'under_review'
      ) AS "currentUnderReviewListings",

      (
        SELECT COUNT(*)::int
        FROM current_period
        WHERE status = 'inactive'
      ) AS "currentInactiveListings"
    `,
      scope.params,
    );

    return rows[0] || {};
  }



  /**
   * The original Properties module predates the full Real Estate Workspace.
   * Keep Properties as the source of truth and add only lifecycle records that
   * do not already exist elsewhere in the CRM. Buyers reuse leads; sellers
   * reuse property owners/users. No duplicate customer/property tables.
   */
  private workspaceWhere(alias: string, userId: string, teamId: string | null, workspaceId: string | null) {
    if (teamId) return { where: `${alias}.team_id=$1 AND ${alias}.workspace_instance_id IS NOT DISTINCT FROM $2::uuid`, params: [teamId, workspaceId] };
    return { where: `${alias}.team_id IS NULL AND ${alias}.created_by=$1`, params: [userId] };
  }

  async getRealEstateWorkspaceData(
    userId: string,
    teamId: string | null,
    userRole?: string,
  ) {
    const workspaceId = await this.propertyWorkspace(userId, teamId);

    const propertyScope = { where: teamId ? "team_id=$1 AND workspace_instance_id IS NOT DISTINCT FROM $2::uuid" : "team_id IS NULL AND created_by=$1", params: teamId ? [teamId, workspaceId] : [userId] };
    const showingScope = this.workspaceWhere('s', userId, teamId, workspaceId);
    const offerScope = this.workspaceWhere('o', userId, teamId, workspaceId);
    const txScope = this.workspaceWhere('x', userId, teamId, workspaceId);
    const docScope = this.workspaceWhere('d', userId, teamId, workspaceId);
    const commissionScope = this.workspaceWhere('c', userId, teamId, workspaceId);

    // Buyers are existing CRM leads matched to property inventory. We do not
    // create a second buyer/customer table.
    const { rows: buyers } = await this.db.query(
      `SELECT l.id, l.name, l.email, l.phone, l.status,
              COALESCE(l.parsed_city, '') AS location,
              l.parsed_budget_min AS "budgetMin",
              l.parsed_budget_max AS "budgetMax",
              COUNT(p.id)::int AS "matchCount"
       FROM leads l
       LEFT JOIN properties p
         ON ((p.team_id = l.team_id AND p.workspace_instance_id IS NOT DISTINCT FROM l.workspace_instance_id) OR (p.team_id IS NULL AND l.team_id IS NULL AND p.created_by = l.created_by))
        AND (
          l.property_id = p.id OR
          (p.city IS NOT NULL AND l.parsed_city IS NOT NULL AND LOWER(TRIM(p.city)) = LOWER(TRIM(l.parsed_city))) OR
          (p.price IS NOT NULL
            AND (l.parsed_budget_min IS NULL OR p.price >= l.parsed_budget_min)
            AND (l.parsed_budget_max IS NULL OR p.price <= l.parsed_budget_max))
        )
       WHERE ${propertyScope.where.replaceAll('team_id', 'l.team_id').replaceAll('created_by', 'l.created_by').replaceAll('workspace_instance_id', 'l.workspace_instance_id')}
       GROUP BY l.id
       ORDER BY "matchCount" DESC, l.created_at DESC
       LIMIT 40`,
      propertyScope.params,
    );

    // Sellers are existing property owners/creators; again no duplicated CRM
    // entity is introduced.
    const { rows: sellers } = await this.db.query(
      `SELECT u.id, u.name, u.email, u.phone,
              COUNT(p.id)::int AS "propertyCount",
              MAX(p.title) AS "propertyTitle",
              MAX(p.status) AS "listingStatus",
              COALESCE(SUM(p.price), 0)::numeric AS "listingValue",
              COUNT(*) FILTER (WHERE p.status = 'published')::int AS "activeListings"
       FROM properties p
       LEFT JOIN users u ON u.id = p.created_by
       WHERE ${propertyScope.where.replaceAll('team_id', 'p.team_id').replaceAll('created_by', 'p.created_by').replaceAll('workspace_instance_id', 'p.workspace_instance_id')}
       GROUP BY u.id, u.name, u.email, u.phone
       ORDER BY "listingValue" DESC
       LIMIT 40`,
      propertyScope.params,
    );

    const { rows: showings } = await this.db.query(
      `SELECT s.id, s.property_id AS "propertyId", p.title AS "propertyTitle",
              p.address, p.city, p.state, p.thumbnail_url AS "thumbnailUrl",
              s.buyer_lead_id AS "buyerLeadId", l.name AS "buyerName",
              s.agent_id AS "agentId", a.name AS "agentName",
              s.scheduled_at AS "scheduledAt", s.status, s.notes
       FROM real_estate_showings s
       LEFT JOIN properties p ON p.id = s.property_id AND p.team_id IS NOT DISTINCT FROM s.team_id AND p.workspace_instance_id IS NOT DISTINCT FROM s.workspace_instance_id AND (s.team_id IS NOT NULL OR p.created_by=s.created_by)
       LEFT JOIN leads l ON l.id = s.buyer_lead_id AND l.team_id IS NOT DISTINCT FROM s.team_id AND l.workspace_instance_id IS NOT DISTINCT FROM s.workspace_instance_id AND (s.team_id IS NOT NULL OR l.created_by=s.created_by)
       LEFT JOIN users a ON a.id = s.agent_id
       WHERE ${showingScope.where}
       ORDER BY s.scheduled_at ASC NULLS LAST, s.created_at DESC
       LIMIT 50`,
      showingScope.params,
    );

    const { rows: offers } = await this.db.query(
      `SELECT o.id, o.property_id AS "propertyId", p.title AS "propertyTitle",
              p.address, p.city, p.state, p.thumbnail_url AS "thumbnailUrl",
              o.buyer_lead_id AS "buyerLeadId", l.name AS "buyerName",
              o.amount, COALESCE(o.asking_price, p.price) AS "askingPrice",
              o.status, o.offer_date AS "offerDate", o.notes
       FROM real_estate_offers o
       LEFT JOIN properties p ON p.id = o.property_id AND p.team_id IS NOT DISTINCT FROM o.team_id AND p.workspace_instance_id IS NOT DISTINCT FROM o.workspace_instance_id AND (o.team_id IS NOT NULL OR p.created_by=o.created_by)
       LEFT JOIN leads l ON l.id = o.buyer_lead_id AND l.team_id IS NOT DISTINCT FROM o.team_id AND l.workspace_instance_id IS NOT DISTINCT FROM o.workspace_instance_id AND (o.team_id IS NOT NULL OR l.created_by=o.created_by)
       WHERE ${offerScope.where}
       ORDER BY o.offer_date DESC, o.created_at DESC
       LIMIT 50`,
      offerScope.params,
    );

    const { rows: transactions } = await this.db.query(
      `SELECT x.id, x.property_id AS "propertyId", p.title AS "propertyTitle",
              p.address, p.city, p.state, p.thumbnail_url AS "thumbnailUrl",
              x.buyer_lead_id AS "buyerLeadId", l.name AS "buyerName",
              x.agent_id AS "agentId", a.name AS "agentName",
              COALESCE(x.deal_value, p.price) AS "dealValue", x.stage,
              x.progress, x.closing_date AS "closingDate", x.status, x.notes
       FROM real_estate_transactions x
       LEFT JOIN properties p ON p.id = x.property_id AND p.team_id IS NOT DISTINCT FROM x.team_id AND p.workspace_instance_id IS NOT DISTINCT FROM x.workspace_instance_id AND (x.team_id IS NOT NULL OR p.created_by=x.created_by)
       LEFT JOIN leads l ON l.id = x.buyer_lead_id AND l.team_id IS NOT DISTINCT FROM x.team_id AND l.workspace_instance_id IS NOT DISTINCT FROM x.workspace_instance_id AND (x.team_id IS NOT NULL OR l.created_by=x.created_by)
       LEFT JOIN users a ON a.id = x.agent_id
       WHERE ${txScope.where}
       ORDER BY x.closing_date ASC NULLS LAST, x.created_at DESC
       LIMIT 50`,
      txScope.params,
    );

    const { rows: documents } = await this.db.query(
      `SELECT d.id, d.property_id AS "propertyId", p.title AS "propertyTitle",
              d.title, d.doc_type AS "docType", d.status,
              d.signed_count AS "signedCount", d.signer_count AS "signerCount",
              d.progress, d.stored_file_id AS "storedFileId", d.created_at AS "createdAt"
       FROM real_estate_documents d
       LEFT JOIN properties p ON p.id = d.property_id AND p.team_id IS NOT DISTINCT FROM d.team_id AND p.workspace_instance_id IS NOT DISTINCT FROM d.workspace_instance_id AND (d.team_id IS NOT NULL OR p.created_by=d.created_by)
       WHERE ${docScope.where}
       ORDER BY d.created_at DESC
       LIMIT 50`,
      docScope.params,
    );

    const { rows: commissions } = await this.db.query(
      `SELECT c.id, c.property_id AS "propertyId", p.title AS "propertyTitle",
              p.address, p.city, p.state, p.thumbnail_url AS "thumbnailUrl",
              c.agent_id AS "agentId", a.name AS "agentName",
              c.client_lead_id AS "clientLeadId", l.name AS "clientName",
              c.total_commission AS "totalCommission",
              c.agent_split_pct AS "agentSplitPct",
              c.brokerage_split_pct AS "brokerageSplitPct",
              c.pending_payout AS "pendingPayout", c.paid_amount AS "paidAmount",
              c.payout_date AS "payoutDate", c.status
       FROM real_estate_commissions c
       LEFT JOIN properties p ON p.id = c.property_id AND p.team_id IS NOT DISTINCT FROM c.team_id AND p.workspace_instance_id IS NOT DISTINCT FROM c.workspace_instance_id AND (c.team_id IS NOT NULL OR p.created_by=c.created_by)
       LEFT JOIN users a ON a.id = c.agent_id
       LEFT JOIN leads l ON l.id = c.client_lead_id AND l.team_id IS NOT DISTINCT FROM c.team_id AND l.workspace_instance_id IS NOT DISTINCT FROM c.workspace_instance_id AND (c.team_id IS NOT NULL OR l.created_by=c.created_by)
       WHERE ${commissionScope.where}
       ORDER BY c.payout_date ASC NULLS LAST, c.created_at DESC
       LIMIT 50`,
      commissionScope.params,
    );

    const numberize = (rows: any[], keys: string[]) =>
      rows.map((row) => {
        const out = { ...row };
        keys.forEach((key) => {
          if (out[key] != null) out[key] = Number(out[key]);
        });
        return out;
      });

    const commissionRows = numberize(commissions, [
      'totalCommission', 'agentSplitPct', 'brokerageSplitPct', 'pendingPayout', 'paidAmount',
    ]);

    const grossCommission = commissionRows.reduce((sum, item) => sum + Number(item.totalCommission || 0), 0);
    const agentSplit = commissionRows.reduce(
      (sum, item) => sum + Number(item.totalCommission || 0) * (Number(item.agentSplitPct || 0) / 100),
      0,
    );
    const brokerage = commissionRows.reduce(
      (sum, item) => sum + Number(item.totalCommission || 0) * (Number(item.brokerageSplitPct || 0) / 100),
      0,
    );
    const pendingPayout = commissionRows.reduce((sum, item) => sum + Number(item.pendingPayout || 0), 0);
    const paid = commissionRows.reduce((sum, item) => sum + Number(item.paidAmount || 0), 0);

    return {
      buyers: numberize(buyers, ['budgetMin', 'budgetMax', 'matchCount']),
      sellers: numberize(sellers, ['propertyCount', 'listingValue', 'activeListings']),
      showings,
      offers: numberize(offers, ['amount', 'askingPrice']),
      transactions: numberize(transactions, ['dealValue', 'progress']),
      documents: numberize(documents, ['signedCount', 'signerCount', 'progress']),
      commissions: commissionRows,
      commissionSummary: {
        grossCommission,
        agentSplit,
        brokerage,
        pendingPayout,
        paid,
      },
    };
  }

  async createRealEstateWorkspaceRecord(
    section: string,
    body: any,
    userId: string,
    teamId: string | null,
  ) {
    const workspaceId = await this.propertyWorkspace(userId, teamId);
    const resolvedTeamId = teamId || null;
    for (const [table, id] of [['properties', body.propertyId], ['leads', body.buyerLeadId], ['leads', body.clientLeadId]]) {
      if (!id) continue;
      const { rows } = await this.db.query(`SELECT 1 FROM ${table} WHERE id=$1 AND team_id IS NOT DISTINCT FROM $2::uuid AND workspace_instance_id IS NOT DISTINCT FROM $3::uuid AND ($2::uuid IS NOT NULL OR created_by=$4)`, [id, resolvedTeamId, workspaceId, userId]);
      if (!rows.length) throw new ForbiddenException('Linked record outside selected workspace');
    }
    if (body.agentId) await assertWorkspaceAssignee(this.db, resolvedTeamId, workspaceId, body.agentId, userId);
    if (body.storedFileId) {
      const { rows } = await this.db.query('SELECT 1 FROM stored_files WHERE id=$1 AND user_id=$2 AND team_id IS NOT DISTINCT FROM $3::uuid', [body.storedFileId,userId,resolvedTeamId]);
      if (!rows.length || resolvedTeamId) throw new ForbiddenException('File workspace authorization unavailable');
    }

    if (section === 'showings') {
      const { rows } = await this.db.query(
        `INSERT INTO real_estate_showings
           (workspace_instance_id, team_id, created_by, property_id, buyer_lead_id, agent_id, scheduled_at, status, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [workspaceId, resolvedTeamId, userId, body.propertyId || null, body.buyerLeadId || null,
         body.agentId || null, body.scheduledAt || null, body.status || 'scheduled', body.notes || null],
      );
      return rows[0];
    }

    if (section === 'offers') {
      const { rows } = await this.db.query(
        `INSERT INTO real_estate_offers
           (workspace_instance_id, team_id, created_by, property_id, buyer_lead_id, amount, asking_price, status, offer_date, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [workspaceId, resolvedTeamId, userId, body.propertyId || null, body.buyerLeadId || null,
         body.amount || null, body.askingPrice || null, body.status || 'pending', body.offerDate || new Date(), body.notes || null],
      );
      return rows[0];
    }

    if (section === 'transactions') {
      const { rows } = await this.db.query(
        `INSERT INTO real_estate_transactions
           (workspace_instance_id, team_id, created_by, property_id, buyer_lead_id, agent_id, deal_value, stage, progress, closing_date, status, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [workspaceId, resolvedTeamId, userId, body.propertyId || null, body.buyerLeadId || null,
         body.agentId || null, body.dealValue || null, body.stage || 'under_contract',
         Math.max(0, Math.min(100, Number(body.progress || 0))), body.closingDate || null,
         body.status || 'active', body.notes || null],
      );
      return rows[0];
    }

    if (section === 'documents') {
      if (!body.title) throw new BadRequestException('Document title is required');
      const { rows } = await this.db.query(
        `INSERT INTO real_estate_documents
           (workspace_instance_id, team_id, created_by, property_id, title, doc_type, status, signed_count, signer_count, progress, stored_file_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [workspaceId, resolvedTeamId, userId, body.propertyId || null, body.title, body.docType || null,
         body.status || 'pending', Number(body.signedCount || 0), Number(body.signerCount || 0),
         Math.max(0, Math.min(100, Number(body.progress || 0))), body.storedFileId || null],
      );
      return rows[0];
    }

    if (section === 'commissions') {
      const { rows } = await this.db.query(
        `INSERT INTO real_estate_commissions
           (workspace_instance_id, team_id, created_by, property_id, agent_id, client_lead_id, total_commission,
            agent_split_pct, brokerage_split_pct, pending_payout, paid_amount, payout_date, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [workspaceId, resolvedTeamId, userId, body.propertyId || null, body.agentId || null,
         body.clientLeadId || null, Number(body.totalCommission || 0),
         Number(body.agentSplitPct ?? 50), Number(body.brokerageSplitPct ?? 50),
         Number(body.pendingPayout || 0), Number(body.paidAmount || 0),
         body.payoutDate || null, body.status || 'pending'],
      );
      return rows[0];
    }

    throw new BadRequestException(`Unsupported real estate workspace section: ${section}`);
  }

}
