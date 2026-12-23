import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  DisputeEntityType,
  DisputeReason,
  DisputeStatus,
} from '@prisma/client';

export const DISPUTE_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'status',
] as const;
export const DISPUTE_SORT_ORDERS = ['asc', 'desc'] as const;

export type DisputeSortField = (typeof DISPUTE_SORT_FIELDS)[number];
export type DisputeSortOrder = (typeof DISPUTE_SORT_ORDERS)[number];

export class ListDisputesDto {
  @IsOptional()
  @IsEnum(DisputeStatus)
  status?: DisputeStatus;

  @IsOptional()
  @IsEnum(DisputeReason)
  reason?: DisputeReason;

  @IsOptional()
  @IsEnum(DisputeEntityType)
  entityType?: DisputeEntityType;

  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @IsOptional()
  @IsDateString()
  dateTo?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @IsOptional()
  @IsIn(DISPUTE_SORT_FIELDS)
  sort?: DisputeSortField = 'createdAt';

  @IsOptional()
  @IsIn(DISPUTE_SORT_ORDERS)
  order?: DisputeSortOrder = 'desc';
}

export class AdminListDisputesDto extends ListDisputesDto {
  @IsOptional()
  @IsString()
  @Matches(
    /^(me|unassigned|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    { message: 'assignee must be `me`, `unassigned`, or a user UUID' },
  )
  assignee?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minAgeDays?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  maxAgeDays?: number;
}
