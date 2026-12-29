import { IsOptional, IsInt, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class ClaimQueueItemDto {
  @ApiPropertyOptional({ description: 'Claim expiration time in minutes (default 30)', default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expiresInMinutes?: number = 30;
}
