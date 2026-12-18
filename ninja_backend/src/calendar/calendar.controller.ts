import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  ForbiddenException,
} from "@nestjs/common";

import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { PaymentGuard } from "../auth/guards/payment.guard";
import { UsageService } from "../plans/usage.service";
import { CalendarAccessService } from "./calendar-access.service";
import { InternalCalendarService } from "./internal-calendar.service";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { CalendarService } from "./calendar.service";
import { BookingEngineService } from "./booking-engine.service";

@Controller("calendar")
@UseGuards(JwtAuthGuard, PaymentGuard)
export class CalendarController {
  constructor(
    private readonly calendar: CalendarService,
    private readonly bookingEngine: BookingEngineService,
    private readonly access: CalendarAccessService,
    private readonly internalCalendar: InternalCalendarService,
    private readonly usage: UsageService,
  ) {}

  private requireTeam(user: any): string {
    if (!user?.teamId) {
      throw new ForbiddenException("User must belong to a team");
    }
    return user.teamId;
  }

  private userId(user: any): string | null {
    const id = user?.id || user?._id || user?.userId;
    if (!id) throw new ForbiddenException("User identity required");
    return id;
  }

  @Get("context")
  context(@CurrentUser() user: any) { return this.access.context(user); }

  @Get("appointments")
  async list(
    @CurrentUser() user: any,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("leadId") leadId?: string,
    @Query("contactId") contactId?: string,
  ) {
    const scope = await this.access.authorized(user);
    if (scope.mode === "personal") {
      if (leadId || contactId) throw new ForbiddenException('CRM workspace required for linked appointments');
      return this.internalCalendar.list(scope.ownerId, from, to);
    }
    return this.calendar.list(scope.teamId, { from, to, leadId, contactId }, this.userId(user) || "");
  }

  @Get("stats")
  async stats(
    @CurrentUser() user: any,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    const scope = await this.access.authorized(user);
    return scope.mode === "personal" ? this.internalCalendar.stats(scope.ownerId,from,to) : this.calendar.stats(scope.teamId, this.userId(user) || "", from, to);
  }

  // Active team members for the "Assigned Agent" dropdown.
  @Get("team-members")
  async teamMembers(@CurrentUser() user: any) {
    const scope = await this.access.authorized(user);
    return scope.mode === "personal" ? this.internalCalendar.members(scope.ownerId) : this.calendar.teamMembers(scope.teamId, this.userId(user) || "");
  }

  // Type-ahead search across leads + contacts for linking an appointment to a
  // CRM record.
  @Get("crm-search")
  async crmSearch(@CurrentUser() user: any, @Query("q") q = "") {
    const scope = await this.access.authorized(user);
    if (scope.mode === "personal") throw new ForbiddenException("CRM workspace required for contact search");
    return this.calendar.crmSearch(scope.teamId, q, this.userId(user) || "");
  }

  // AI booking engine (Phase 1) — deterministic, rules-aware slot validation.
  // Read-only preview: returns a decision (slot_found / out_of_hours /
  // conflict / cap_reached / in_past / invalid) without writing anything.
  @Post("booking-engine/preview")
  async previewSlot(
    @CurrentUser() user: any,
    @Body() body: { desiredStartIso: string },
  ) {
    await this.calendar.authorizeLegacyBooking(this.requireTeam(user), this.userId(user) || "");
    return this.bookingEngine.computeSlot(
      this.requireTeam(user),
      body?.desiredStartIso,
    );
  }

  // Book the slot (re-validates first). Stored status honors auto_confirm /
  // require_human_approval. This does NOT touch the live WhatsApp path.
  @Post("booking-engine/book")
  async bookSlot(
    @CurrentUser() user: any,
    @Body()
    body: {
      desiredStartIso: string;
      title?: string;
      leadId?: string;
      contactId?: string;
      propertyId?: string;
      attendeeName?: string;
      attendeeEmail?: string;
    },
  ) {
    await this.calendar.authorizeLegacyBooking(this.requireTeam(user), this.userId(user) || "");
    return this.bookingEngine.confirmBooking(
      this.requireTeam(user),
      this.userId(user),
      body?.desiredStartIso,
      body,
    );
  }

  // Activity log for a single appointment (who did what, and when).
  @Get("appointments/:id/activity")
  async activity(@CurrentUser() user: any, @Param("id") id: string) {
    const scope = await this.access.authorized(user);
    return scope.mode === "personal" ? this.internalCalendar.activity(scope.ownerId, id) : this.calendar.getActivity(scope.teamId, id, this.userId(user) || "");
  }

  @Post("appointments")
  async create(@CurrentUser() user: any, @Body() body: any) {
    const scope = await this.access.authorized(user);
    if (scope.mode === "personal") return this.internalCalendar.create(scope.ownerId, body);
    // Preserve the original Calendar feature gate for customer workspaces.
    if (!(await this.usage.featureAllowed(scope.teamId, "calendar"))) {
      throw new ForbiddenException("🔒 Calendar is not included in the Free plan. Upgrade to unlock it.");
    }
    if (body?.calendarScope === "personal") throw new ForbiddenException("Calendar scope changed; reload Calendar");
    return this.calendar.create(scope.teamId, this.userId(user), body);
  }

  @Patch("appointments/:id")
  async update(
    @CurrentUser() user: any,
    @Param("id") id: string,
    @Body() body: any,
  ) {
    const scope = await this.access.authorized(user);
    if (scope.mode === "personal") return this.internalCalendar.update(scope.ownerId,id,body);
    if (body?.calendarScope === "personal") throw new ForbiddenException("Calendar scope changed; reload Calendar");
    return this.calendar.update(scope.teamId,id,body,this.userId(user));
  }

  @Delete("appointments/:id")
  async remove(@CurrentUser() user: any, @Param("id") id: string) {
    const scope = await this.access.authorized(user);
    return scope.mode === "personal" ? this.internalCalendar.remove(scope.ownerId,id) : this.calendar.remove(scope.teamId, id, this.userId(user) || "");
  }
}
