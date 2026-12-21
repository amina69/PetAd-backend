import { IsOptional, IsEnum, IsInt, Min, Max, IsString } from 'class-validator';
import { Type } from 'class-transformer';

export enum AdminApprovalType {
  ADOPTION = 'ADOPTION',
  CUSTODY = 'CUSTODY',
  DOCUMENT = 'DOCUMENT',
  USER = 'USER',
}

export enum AdminApprovalStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  REVIEWING = 'REVIEWING',
}

export class AdminApprovalsQueryDto {
  @IsOptional()
  @IsEnum(AdminApprovalType)
  type?: AdminApprovalType;

  @IsOptional()
  @IsEnum(AdminApprovalStatus)
  status?: AdminApprovalStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  olderThanDays?: number;

  @IsOptional()
  @IsString()
  assignee?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @IsOptional()
  @IsString()
  sort?: string = 'age';
}
