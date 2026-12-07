import { randomUUID } from 'crypto';
import { ForbiddenException } from '@nestjs/common';
import { AiUnitsService } from '../../ai-units/ai-units.service';
import {
  Controller,
  Post,
  Get,
  Body,
  UseGuards,
} from '@nestjs/common';
import { AiAssistantService, ChatRequestDto, AnalyzeLeadDto, SuggestPropertiesDto } from './ai-assistant.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PaymentGuard } from '../../auth/guards/payment.guard';
import { VaRestrictionGuard } from '../../auth/guards/va-restriction.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { AiFeaturesGuard } from '../../subscriptions/guards/ai-features.guard';
import { FeatureAccessGuard } from '../../plans/feature-access.guard';
import { RequireFeature } from '../../plans/require-feature.decorator';

@Controller('integrations/ai')
@UseGuards(JwtAuthGuard, VaRestrictionGuard, PaymentGuard)
export class AiAssistantController {
  constructor(private readonly aiAssistantService: AiAssistantService, private readonly aiUnits: AiUnitsService) {}

  private async execute<T>(user: any, run: (scope: Awaited<ReturnType<AiUnitsService['guardWorkspaceUser']>>) => Promise<T>): Promise<T> {
    const scope = await this.aiUnits.guardWorkspaceUser(user, 'writing');
    const result = await run(scope);
    const current = await this.aiUnits.getWorkspaceAiEntitlement(user);
    if (current.teamId !== scope.teamId || current.workspaceInstanceId !== scope.workspaceInstanceId || current.unlimited !== scope.unlimited) throw new ForbiddenException('Workspace entitlement changed');
    await this.aiUnits.settleWorkspaceUser(user, 'writing', scope, `assistant:${randomUUID()}`);
    return result;
  }

  @Post('chat')
  @UseGuards(AiFeaturesGuard, FeatureAccessGuard)
  @RequireFeature('advancedAiAgent')
  async chat(
    @Body() chatRequestDto: ChatRequestDto,
    @CurrentUser() user: any,
  ) {
    const result = await this.execute(user, scope => this.aiAssistantService.chat({ messages: chatRequestDto.messages, context: { userId: user.id, teamId: scope.teamId } }));
    return {
      success: true,
      data: result,
    };
  }

  @Post('analyze-lead')
  @UseGuards(AiFeaturesGuard, FeatureAccessGuard)
  @RequireFeature('advancedAiAgent')
  async analyzeLead(
    @Body() analyzeLeadDto: AnalyzeLeadDto,
    @CurrentUser() user: any,
  ) {
    const result = await this.execute(user, scope => this.aiAssistantService.analyzeLead(analyzeLeadDto, scope));
    return {
      success: true,
      data: result,
    };
  }

  @Post('suggest-properties')
  @UseGuards(AiFeaturesGuard, FeatureAccessGuard)
  @RequireFeature('advancedAiAgent')
  async suggestProperties(
    @Body() suggestPropertiesDto: SuggestPropertiesDto,
    @CurrentUser() user: any,
  ) {
    const suggestions = await this.execute(user, scope => this.aiAssistantService.suggestProperties(suggestPropertiesDto, scope));
    return {
      success: true,
      data: {
        suggestions,
        count: suggestions.length,
      },
    };
  }

  @Get('config/status')
  async getConfigStatus() {
    return this.aiAssistantService.getConfigStatus();
  }
}

