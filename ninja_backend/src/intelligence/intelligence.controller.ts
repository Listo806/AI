import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { DatabaseService } from '../database/database.service';
import { resolveWorkspaceContext } from '../workspaces/workspace-context';
import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiQuery, ApiBody, ApiBearerAuth } from '@nestjs/swagger';
import { BuyerEventsService } from './services/buyer-events.service';
import { IntentScoringService } from './services/intent-scoring.service';
import { MarketSignalsService } from './services/market-signals.service';
import { LogEventDto } from './dto/log-event.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { VaRestrictionGuard } from '../auth/guards/va-restriction.guard';

@ApiTags('intelligence')
@Controller()
export class IntelligenceController {
  constructor(
    private readonly db: DatabaseService,
    private readonly buyerEventsService: BuyerEventsService,
    private readonly intentScoringService: IntentScoringService,
    private readonly marketSignalsService: MarketSignalsService,
  ) {}

  /**
   * POST /api/events
   * Public endpoint for logging buyer behavior events
   */
  @Post('events')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ 
    summary: 'Log a buyer behavior event',
    description: 'Public endpoint for logging buyer behavior events. Creates buyer record if it does not exist. Automatically detects revisits for listing_view events.'
  })
  @ApiBody({ type: LogEventDto })
  @ApiResponse({ 
    status: 201, 
    description: 'Event logged successfully',
    schema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', example: true },
        data: {
          type: 'object',
          properties: {
            event: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                buyerId: { type: 'string', format: 'uuid' },
                eventType: { type: 'string', enum: ['property_search', 'filters_applied', 'listing_view', 'favorite_added', 'favorite_removed', 'saved_search', 'revisit', 'contacted', 'session_start', 'session_end'] },
                propertyId: { type: 'string', format: 'uuid', nullable: true },
                zoneId: { type: 'string', format: 'uuid', nullable: true },
                metadata: { type: 'object', nullable: true },
                createdAt: { type: 'string', format: 'date-time' }
              }
            },
            intentScore: {
              type: 'object',
              properties: {
                buyerId: { type: 'string', format: 'uuid' },
                score: { type: 'number', example: 45.5, minimum: 0, maximum: 100 },
                lastCalculatedAt: { type: 'string', format: 'date-time', nullable: true },
                lastActivityAt: { type: 'string', format: 'date-time', nullable: true }
              }
            }
          }
        }
      }
    }
  })
  @ApiResponse({ status: 400, description: 'Invalid input' })
  async logEvent(@Body() dto: LogEventDto) {
    const event = await this.buyerEventsService.logEvent(dto);
    
    // Get updated intent score
    const intentScore = await this.intentScoringService.getIntentScore(dto.buyerId);
    
    return {
      success: true,
      data: {
        event,
        intentScore: intentScore ? {
          buyerId: intentScore.buyerId,
          score: parseFloat(intentScore.score.toString()),
          lastCalculatedAt: intentScore.lastCalculatedAt,
          lastActivityAt: intentScore.lastActivityAt,
        } : {
          buyerId: dto.buyerId,
          score: 0,
          lastCalculatedAt: null,
          lastActivityAt: null,
        },
      },
    };
  }

  /**
   * GET /api/buyers/:id/intent
   * Get buyer intent score and history
   */
  @Get('buyers/:id/intent')
  @UseGuards(JwtAuthGuard, VaRestrictionGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ 
    summary: 'Get buyer intent score',
    description: 'Retrieves the current intent score for a buyer (0-100). Returns workspace-scoped property events only; optional history is reconstructed from those events.'
  })
  @ApiParam({ name: 'id', description: 'Buyer ID (UUID)', type: String })
  @ApiQuery({ name: 'includeHistory', required: false, type: Boolean, description: 'Set to true to include score change history' })
  @ApiResponse({ 
    status: 200, 
    description: 'Buyer intent score retrieved successfully',
    schema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', example: true },
        data: {
          type: 'object',
          properties: {
            buyerId: { type: 'string', format: 'uuid' },
            score: { type: 'number', example: 45.5, minimum: 0, maximum: 100 },
            lastCalculatedAt: { type: 'string', format: 'date-time', nullable: true },
            lastActivityAt: { type: 'string', format: 'date-time', nullable: true },
            lastEventAt: { type: 'string', format: 'date-time', nullable: true },
            updatedAt: { type: 'string', format: 'date-time', nullable: true },
            history: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  scoreBefore: { type: 'number' },
                  scoreAfter: { type: 'number' },
                  changeReason: { type: 'string' },
                  eventId: { type: 'string', format: 'uuid', nullable: true },
                  createdAt: { type: 'string', format: 'date-time' }
                }
              }
            }
          }
        }
      }
    }
  })
  @ApiResponse({ status: 404, description: 'Buyer not found' })
  async getBuyerIntent(
    @Param('id') buyerId: string,
    @CurrentUser() user: any,
    @Query('includeHistory') includeHistory?: string,
  ) {
    const teamId = user?.teamId || user?.team_id;
    const workspaceId = await resolveWorkspaceContext(this.db, teamId, user?.id, true);
    const { rows } = await this.db.query(`SELECT b.id,b.event_type,b.created_at FROM buyer_events b JOIN properties p ON p.id=b.property_id
      WHERE b.buyer_id=$1 AND p.team_id=$2 AND p.workspace_instance_id=$3 AND b.created_at<=now()
      AND EXISTS (SELECT 1 FROM leads l WHERE l.buyer_id=b.buyer_id AND l.team_id=$2 AND l.workspace_instance_id=$3)
      ORDER BY b.created_at,b.id`, [buyerId,teamId,workspaceId]);
    const weights: Record<string,number> = {property_search:2,filters_applied:3,listing_view:4,favorite_added:5,favorite_removed:-2,saved_search:8,revisit:6,contacted:25};
    let score=0;
    let previous: number|null=null;
    const history: any[]=[];
    const round=(n:number)=>Math.round(n*100)/100;
    for (const row of rows) {
      if (!Object.prototype.hasOwnProperty.call(weights,row.event_type)) continue;
      const at=new Date(row.created_at).getTime();
      if (!Number.isFinite(at)) continue;
      if (previous!==null) score*=Math.pow(0.95,Math.max(0,at-previous)/86400000);
      const before=score;
      score=Math.max(0,Math.min(100,score+weights[row.event_type]));
      previous=at;
      if (includeHistory==='true') history.push({scoreBefore:round(before),scoreAfter:round(score),changeReason:row.event_type,eventId:row.id,createdAt:row.created_at});
    }
    if (previous!==null) score*=Math.pow(0.95,Math.max(0,Date.now()-previous)/86400000);
    if (await resolveWorkspaceContext(this.db,teamId,user?.id,true)!==workspaceId) throw new NotFoundException('Workspace changed');
    const last=previous===null?null:new Date(previous);
    return {success:true,data:{buyerId,score:round(score),lastCalculatedAt:new Date(),lastActivityAt:last,lastEventAt:last,updatedAt:last,history:includeHistory==='true'?history:undefined}};
  }

  /**
   * GET /api/market/signals
   * Get market signals for a zone
   */
  @Get('market/signals')
  @UseGuards(JwtAuthGuard, VaRestrictionGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ 
    summary: 'Get market signals for a zone',
    description: 'Retrieves zone-level market analytics including new listings, sold/closed counts, active inventory, and inventory change flags (scarcity/increase).'
  })
  @ApiQuery({ name: 'zoneId', required: true, description: 'Zone ID (UUID)', type: String })
  @ApiResponse({ 
    status: 200, 
    description: 'Market signals retrieved successfully',
    schema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', example: true },
        data: {
          type: 'object',
          properties: {
            zoneId: { type: 'string', format: 'uuid' },
            zoneName: { type: 'string', example: 'Quito – Cumbayá' },
            newListingsCount7d: { type: 'number', example: 12 },
            newListingsCount30d: { type: 'number', example: 45 },
            soldCount7d: { type: 'number', example: 3 },
            soldCount30d: { type: 'number', example: 15 },
            closedCount7d: { type: 'number', example: 2 },
            closedCount30d: { type: 'number', example: 8 },
            activeListingsCount: { type: 'number', example: 28 },
            inventoryChange: {
              type: 'object',
              properties: {
                isScarcity: { type: 'boolean', description: 'True if active listings < 15' },
                isIncrease: { type: 'boolean', description: 'True if increase > 25% vs baseline' },
                percentageChange: { type: 'number', example: 28.5 }
              }
            },
            calculatedAt: { type: 'string', format: 'date-time' }
          }
        }
      }
    }
  })
  @ApiResponse({ status: 404, description: 'Zone not found' })
  async getMarketSignals(@Query('zoneId') zoneId: string, @CurrentUser() user: any) {
    if (!zoneId) {
      throw new NotFoundException('zoneId query parameter is required');
    }

    const teamId=user?.teamId || user?.team_id;
    const workspaceId=await resolveWorkspaceContext(this.db,teamId,user?.id,true);
    const signals = await this.marketSignalsService.getMarketSignals(zoneId,{teamId,workspaceId});
    if(await resolveWorkspaceContext(this.db,teamId,user?.id,true)!==workspaceId) throw new NotFoundException('Workspace changed');
    return {
      success: true,
      data: signals,
    };
  }
}
