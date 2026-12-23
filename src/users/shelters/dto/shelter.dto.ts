import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ShelterVerificationStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class ApplyShelterDto {
  @ApiProperty({ example: 'Happy Paws Rescue', maxLength: 200 })
  @IsString()
  @Matches(/\S/, { message: 'orgName must not be blank' })
  @MinLength(2)
  @MaxLength(200)
  orgName!: string;

  @ApiProperty({
    example: 'RC-1234567',
    description:
      'Charity or business registration number. Each number can back one shelter.',
    maxLength: 64,
  })
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 ./-]{1,63}$/, {
    message:
      'registrationNumber must be 2-64 letters, digits, spaces, dots, slashes or hyphens',
  })
  registrationNumber!: string;

  @ApiProperty({ example: '12 Shelter Road, Lagos', maxLength: 500 })
  @IsString()
  @Matches(/\S/, { message: 'address must not be blank' })
  @MinLength(5)
  @MaxLength(500)
  address!: string;

  @ApiProperty({ example: '+2348012345678' })
  @IsString()
  @Matches(/^\+?[0-9][0-9 ()-]{6,19}$/, {
    message: 'phone must be a phone number (digits, spaces, () or -)',
  })
  phone!: string;
}

export class RejectShelterDto {
  @ApiProperty({
    description: 'Why the application was rejected (shown to the applicant)',
    example: 'The registration number does not match the organisation name',
    maxLength: 1000,
  })
  @IsString()
  @IsNotEmpty({ message: 'reason is required' })
  @Matches(/\S/, { message: 'reason must not be blank' })
  @MaxLength(1000)
  reason!: string;
}

export class ListShelterApplicationsDto {
  @ApiPropertyOptional({ enum: ShelterVerificationStatus })
  @IsOptional()
  @IsEnum(ShelterVerificationStatus)
  status?: ShelterVerificationStatus;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

export class ShelterProfileDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  userId!: string;

  @ApiProperty()
  orgName!: string;

  @ApiProperty()
  registrationNumber!: string;

  @ApiProperty()
  address!: string;

  @ApiProperty()
  phone!: string;

  @ApiProperty({ enum: ShelterVerificationStatus })
  verificationStatus!: ShelterVerificationStatus;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  verifiedAt!: Date | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true })
  rejectedAt!: Date | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  rejectionReason!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}
