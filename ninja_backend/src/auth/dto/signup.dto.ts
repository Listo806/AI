import {
  IsString,
  IsNotEmpty,
  IsEmail,
  IsEnum,
  IsObject,
  IsOptional,
  IsIn,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserRole } from '../../users/entities/user.entity';

export class SignupDto {
  @IsOptional()
  marketingConsent?: boolean;
  @ApiPropertyOptional({ description: "Customer full name" })
  @IsOptional()
  @IsString()
  fullName?: string;

  @ApiPropertyOptional({ description: 'Customer phone / WhatsApp' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiProperty({ example: 'user@example.com', description: 'User email address' })
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @ApiProperty({ example: 'password123', description: 'User password (min 6 characters)', minLength: 6 })
  @IsString()
  @IsNotEmpty()
  password: string;

  @ApiProperty({ enum: UserRole, example: UserRole.OWNER, description: 'User role' })
  @IsEnum(UserRole)
  @IsNotEmpty()
  role: UserRole;

  @ApiPropertyOptional({
    example: 'es',
    description: 'Preferred language for localized emails and UI (en, es, pt)',
  })
  @IsOptional()
  @IsString()
  @IsIn(['en', 'es', 'pt'])
  language?: string;

  @ApiPropertyOptional({ description: 'CRM workspace selected at account creation' })
  @IsOptional()
  @IsString()
  @IsIn(['business-suite', 'sales', 'e-commerce', 'customer-service', 'real-estate', 'financial_services', 'insurance', 'aesthetic-wellness', 'clinic-medical'])
  selectedWorkspaceId?: string;

  @ApiPropertyOptional({ description: 'Original website URL, including domain' })
  @IsOptional()
  @IsString()
  originalSourceUrl?: string;

  @ApiPropertyOptional({ description: 'Original product platform: CRM, Marketplace, Vacation Rentals, Charts' })
  @IsOptional()
  @IsString()
  @IsIn(['CRM', 'Marketplace', 'Vacation Rentals', 'Charts'])
  originalPlatform?: string;

  // Where the visitor originally came from, as recorded by the browser on their
  // first visit. Optional, and stored once: a later visit never replaces it.
  @ApiPropertyOptional({
    description:
      'First-touch acquisition: { source, medium, campaign, landingRoute, firstVisitAt }',
  })
  @IsOptional()
  @IsObject()
  firstTouch?: Record<string, any>;

  @IsOptional()
  @IsString()
  taboolaClickId?: string;

  @ApiPropertyOptional({
    description:
      'Last-touch acquisition: the visit that brought the customer back. Same shape as firstTouch, plus referrerHost and lastVisitAt. Never replaces the first touch.',
  })
  @IsOptional()
  @IsObject()
  lastTouch?: Record<string, any>;
}

