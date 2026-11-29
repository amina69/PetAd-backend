import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const MINOR_UNITS = /^\d{1,19}$/;

export class CreateRefundRequestDto {
  @ApiProperty({
    minLength: 20,
    description: 'Why the payment should be refunded (at least 20 characters).',
  })
  @IsString()
  @MinLength(20)
  @MaxLength(1000)
  reason!: string;

  @ApiPropertyOptional({
    example: '2500',
    description:
      'Amount in integer minor units, as a decimal string. Defaults to the ' +
      'full remaining refundable amount.',
  })
  @IsOptional()
  @IsString()
  @Matches(MINOR_UNITS, {
    message: 'amountMinor must be an integer string of minor units',
  })
  amountMinor?: string;
}

export class ApproveRefundDto {
  @ApiPropertyOptional({
    example: '2500',
    description:
      'Amount in integer minor units to refund. Omit to approve the requested ' +
      'amount; a smaller amount is recorded as a partial approval.',
  })
  @IsOptional()
  @IsString()
  @Matches(MINOR_UNITS, {
    message: 'amountMinor must be an integer string of minor units',
  })
  amountMinor?: string;

  @ApiProperty({ description: 'Decision reason shown to the requester.' })
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  reason!: string;
}

export class DenyRefundDto {
  @ApiProperty({
    description: 'Why the request was denied, shown to the requester.',
  })
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  reason!: string;
}
