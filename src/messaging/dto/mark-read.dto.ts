import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class MarkReadDto {
  @ApiPropertyOptional({ description: 'Last read message id' })
  @IsOptional()
  @IsString()
  messageId?: string;

  @ApiPropertyOptional({ description: 'Alias for messageId' })
  @IsOptional()
  @IsString()
  lastReadMessageId?: string;
}
