import { IsString, IsNotEmpty, MaxLength, IsBoolean, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateDisputeCommentDto {
  @ApiProperty({ description: 'Comment body (max 2000 chars, plain text)', maxLength: 2000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  body: string;

  @ApiPropertyOptional({ description: 'Flag for internal admin notes' })
  @IsBoolean()
  @IsOptional()
  internal?: boolean;
}
