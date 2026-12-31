import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { DisputeOutcome } from '@prisma/client';

export class AssignDisputeDto {
  @IsOptional()
  @IsString()
  assigneeId?: string;

  /** Backwards-compatible alias for the admin chosen as assignee. */
  @IsOptional()
  @IsString()
  adminId?: string;
}

export class ResolveDisputeDto {
  @IsEnum(DisputeOutcome)
  outcome: DisputeOutcome;

  @IsOptional()
  @IsString()
  note?: string;

  /** Backwards-compatible alias for `note`. */
  @IsOptional()
  @IsString()
  resolution?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(99)
  splitPercent?: number;
}
