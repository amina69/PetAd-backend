import { IsString, IsNotEmpty, MinLength, IsOptional, IsArray, ArrayMaxSize } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateDisputeDto {
  @ApiProperty({
    description: 'The entity ID (e.g. adoption ID or custody ID) being disputed',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsString()
  @IsNotEmpty()
  entity: string;

  @ApiProperty({
    description: 'The reason for opening the dispute',
    example: 'Pet was not delivered as agreed',
  })
  @IsString()
  @IsNotEmpty()
  reason: string;

  @ApiProperty({
    description: 'Detailed description of the dispute (minimum 50 characters)',
    example: 'I have tried contacting the seller multiple times regarding the pet delivery scheduled for yesterday, but there has been no response and the pet has not arrived.',
    minLength: 50,
  })
  @IsString()
  @MinLength(50, { message: 'Description must be at least 50 characters long' })
  description: string;

  @ApiPropertyOptional({
    description: 'Optional list of attachment document IDs',
    type: [String],
    example: ['doc-1', 'doc-2'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(10)
  attachmentIds?: string[];
}
