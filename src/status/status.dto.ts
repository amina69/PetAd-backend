import { ApiProperty } from '@nestjs/swagger';

export enum EntityTypeEnum {
  ADOPTION = 'ADOPTION',
  CUSTODY = 'CUSTODY',
  ESCROW = 'ESCROW',
  DISPUTE = 'DISPUTE',
  DOCUMENT = 'DOCUMENT',
}

export class StatusResponseDto {
  @ApiProperty()
  current!: string;

  @ApiProperty({ type: [String] })
  steps!: string[];

  @ApiProperty({ type: [String] })
  nextActions!: string[];

  @ApiProperty()
  updatedAt!: string;

  @ApiProperty()
  isTerminal!: boolean;
}
