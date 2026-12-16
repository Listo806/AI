import { resolveWorkspaceContext } from "../workspaces/workspace-context";
import { DatabaseService } from "../database/database.service";
import { ForbiddenException } from "@nestjs/common";
import { VaRestrictionGuard } from "../auth/guards/va-restriction.guard";
import { CrmAccessGuard } from "../subscriptions/guards/crm-access.guard";
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { PaymentGuard } from "../auth/guards/payment.guard";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { AestheticWellnessService } from "./aesthetic-wellness.service";

@ApiTags("aesthetic-wellness")
@ApiBearerAuth("JWT-auth")
@Controller("aesthetic-wellness")
@UseGuards(JwtAuthGuard, VaRestrictionGuard, CrmAccessGuard, PaymentGuard)
export class AestheticWellnessController {
  constructor(private readonly service: AestheticWellnessService, private readonly db: DatabaseService) {}

  private teamId(user: any) {
    return user?.teamId || user?.team_id || null;
  }

  private async instance(user: any, write = false) {
    const team = this.teamId(user);
    const instance = await resolveWorkspaceContext(this.db, team, user?.id, false);
    const { rows } = await this.db.query(`SELECT id FROM workspace_entitlements WHERE team_id=$1 AND id=$2 AND workspace_id='aesthetic-wellness'`, [team, instance]);
    if (!rows.length) throw new ForbiddenException("Select an Aesthetic & Wellness workspace.");
    if (write && !["owner", "admin", "super_admin", "developer"].includes(String(user?.role || "").toLowerCase())) throw new ForbiddenException("Workspace configuration permission required.");
    return instance;
  }

  @Get("dashboard")
  async dashboard(
    @CurrentUser() user: any,
    @Query("range") range = "today",
    @Query("location_id") locationId?: string,
    @Query("provider_id") providerId?: string,
  ) {
    try {
      return await this.service.getDashboard(this.teamId(user), await this.instance(user), {
        range,
        locationId,
        providerId,
      });
    } catch (error: any) {
      console.error("[AESTHETIC DASHBOARD ERROR]", {
        message: error?.message,
        code: error?.code,
        detail: error?.detail,
        table: error?.table,
        column: error?.column,
        constraint: error?.constraint,
        stack: error?.stack,
      });

      throw error;
    }
  }

  @Get("setup-status")
  async setupStatus(@CurrentUser() user: any) {
    return this.service.getSetupStatus(this.teamId(user), await this.instance(user));
  }

  @Get("conversion-flow")
  async conversionFlow(@CurrentUser() user: any) {
    return this.service.getConversionFlow(this.teamId(user), await this.instance(user));
  }

  @Patch("pipeline-config")
  async savePipeline(@CurrentUser() user: any, @Body() body: any) {
    return this.service.savePipelineConfig(
      this.teamId(user),
      await this.instance(user, true),
      body?.pipelineConfig || body || {},
    );
  }

  @Get("locations")
  async locations(@CurrentUser() user: any) {
    return this.service.listLocations(this.teamId(user), await this.instance(user));
  }

  @Post("locations")
  async createLocation(@CurrentUser() user: any, @Body() body: any) {
    return this.service.saveLocation(this.teamId(user), await this.instance(user, true), body);
  }

  @Patch("locations/:id")
  async updateLocation(
    @CurrentUser() user: any,
    @Param("id") id: string,
    @Body() body: any,
  ) {
    return this.service.saveLocation(this.teamId(user), await this.instance(user, true), body, id);
  }

  @Get("providers")
  async providers(
    @CurrentUser() user: any,
    @Query("location_id") locationId?: string,
  ) {
    return this.service.listProviders(this.teamId(user), await this.instance(user), locationId);
  }

  @Post("providers")
  async createProvider(@CurrentUser() user: any, @Body() body: any) {
    return this.service.saveProvider(this.teamId(user), await this.instance(user, true), body);
  }

  @Patch("providers/:id")
  async updateProvider(
    @CurrentUser() user: any,
    @Param("id") id: string,
    @Body() body: any,
  ) {
    return this.service.saveProvider(this.teamId(user), await this.instance(user, true), body, id);
  }

  @Get("treatments")
  async treatments(@CurrentUser() user: any) {
    return this.service.listTreatments(this.teamId(user), await this.instance(user));
  }

  @Post("treatments")
  async createTreatment(@CurrentUser() user: any, @Body() body: any) {
    return this.service.saveTreatment(this.teamId(user), await this.instance(user, true), body);
  }

  @Patch("treatments/:id")
  async updateTreatment(
    @CurrentUser() user: any,
    @Param("id") id: string,
    @Body() body: any,
  ) {
    return this.service.saveTreatment(this.teamId(user), await this.instance(user, true), body, id);
  }
}
