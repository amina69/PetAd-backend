import { ApiProperty } from '@nestjs/swagger';

const STATUSES = ['CREATED', 'FUNDED', 'RELEASED', 'REFUNDED', 'DISPUTED'];

export class EscrowAssetDto {
  @ApiProperty({ example: 'XLM' })
  code: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: 'Issuing account; null for XLM',
  })
  issuer: string | null;
}

export class EscrowAccountDto {
  @ApiProperty({
    example: 'GBGWKM3CD4IL47QN6X54N6Y33T3JDNVI6AIJ6CD5IM47HG3IG4O36XCU',
    description: 'The escrow account address (public)',
  })
  publicKey: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example:
      'https://stellar.expert/explorer/testnet/account/GBGWKM3CD4IL47QN6X54N6Y33T3JDNVI6AIJ6CD5IM47HG3IG4O36XCU',
    description:
      'Block explorer link; null when the address is not a Stellar account yet',
  })
  explorerUrl: string | null;
}

export class EscrowTransactionDto {
  @ApiProperty({ example: 'b5f1c4…' })
  hash: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'https://stellar.expert/explorer/testnet/tx/b5f1c4…',
    description:
      'Block explorer link; null when the hash is not a Stellar transaction hash',
  })
  explorerUrl: string | null;
}

export class EscrowTransactionsDto {
  @ApiProperty({ type: EscrowTransactionDto, nullable: true })
  funding: EscrowTransactionDto | null;

  @ApiProperty({ type: EscrowTransactionDto, nullable: true })
  release: EscrowTransactionDto | null;

  @ApiProperty({ type: EscrowTransactionDto, nullable: true })
  refund: EscrowTransactionDto | null;
}

export class EscrowAgreementDto {
  @ApiProperty({ enum: ['ADOPTION', 'CUSTODY'], example: 'ADOPTION' })
  type: 'ADOPTION' | 'CUSTODY';

  @ApiProperty({ example: 'uuid' })
  id: string;
}

export class EscrowEventDto {
  @ApiProperty({ example: 'ESCROW_FUNDED' })
  type: string;

  @ApiProperty({ type: String, nullable: true, example: null })
  txHash: string | null;

  @ApiProperty({ type: String, nullable: true, example: null })
  explorerUrl: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    example: { fromStatus: 'CREATED', toStatus: 'FUNDED' },
  })
  payload: Record<string, unknown>;
}

/**
 * GET /escrow/:id. Built field by field from the database row, so the
 * encrypted secret, signer configuration and anything else not listed here
 * can never leak into it.
 */
export class EscrowResponseDto {
  @ApiProperty({ example: 'uuid' })
  id: string;

  @ApiProperty({ enum: STATUSES, example: 'FUNDED' })
  status: string;

  @ApiProperty({
    example: '100.00',
    description: 'Decimal string, never a float',
  })
  amount: string;

  @ApiProperty({ type: EscrowAssetDto })
  asset: EscrowAssetDto;

  @ApiProperty({ type: EscrowAccountDto })
  account: EscrowAccountDto;

  @ApiProperty({ type: EscrowTransactionsDto })
  transactions: EscrowTransactionsDto;

  @ApiProperty({ type: EscrowAgreementDto, nullable: true })
  agreement: EscrowAgreementDto | null;

  @ApiProperty({
    enum: ['testnet', 'mainnet', 'futurenet'],
    example: 'testnet',
  })
  network: string;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt: string;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt: string;

  @ApiProperty({
    type: [EscrowEventDto],
    description: 'Read-only history, oldest first',
  })
  events: EscrowEventDto[];
}

export class EscrowOnChainDto {
  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  checkedAt: string;

  @ApiProperty({
    type: Boolean,
    nullable: true,
    example: true,
    description: 'Null when Horizon could not be reached',
  })
  accountExists: boolean | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '100.0000000',
    description: "The escrow account's balance of the escrow asset",
  })
  balance: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: 'Stable STELLAR_* code when the lookup failed',
  })
  error: string | null;
}

/** GET /escrow/:id/status. The frontend reads `status`. */
export class EscrowStatusResponseDto {
  @ApiProperty({ example: 'uuid' })
  id: string;

  @ApiProperty({ enum: STATUSES, example: 'DISPUTED' })
  status: string;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt: string;

  @ApiProperty({
    type: EscrowOnChainDto,
    nullable: true,
    description:
      'Only with ?refresh=true: what Horizon reports for the escrow account, cached for 10 seconds',
  })
  onChain: EscrowOnChainDto | null;
}
