import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateConversationDto {
  @ApiProperty({ description: 'Pet the conversation is about' })
  @IsString()
  @IsNotEmpty()
  petId: string;

  @ApiPropertyOptional({ description: 'Other participant user id' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  participantId?: string;

  @ApiPropertyOptional({ description: 'Alias for participantId' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  userId?: string;

  @ApiPropertyOptional({ description: 'Alias for participantId' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  recipientId?: string;
}
