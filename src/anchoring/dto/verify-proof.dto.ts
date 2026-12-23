import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { TrustProofEntryDto } from '../../trust/dto/trust.dto';

const HEX_32 = /^[a-f0-9]{64}$/i;

/** A body with `eventHash` is an inclusion proof; anything else a bundle. */
export const isInclusionProof = (body: VerifyProofDto): boolean =>
  body.eventHash !== undefined;
const isTrustBundle = (body: VerifyProofDto): boolean =>
  body.eventHash === undefined;

/** Trust-bundle fields; none of them may accompany an inclusion proof. */
export const TRUST_BUNDLE_FIELDS = [
  'version',
  'userId',
  'algorithmVersion',
  'score',
  'eventIds',
  'proofs',
  'rootHash',
  'anchoredThrough',
] as const;

export class MerklePathStepDto {
  @ApiProperty({
    description: 'Sibling hash (32-byte hex)',
    pattern: '^[a-f0-9]{64}$',
  })
  @IsString()
  @Matches(HEX_32)
  hash!: string;

  @ApiProperty({
    enum: ['left', 'right'],
    description: 'Side the sibling sits on, relative to the node being proven',
  })
  @IsIn(['left', 'right'])
  position!: 'left' | 'right';
}

/**
 * Body of `POST /verify/proof`. It accepts either of two proofs, and neither
 * carries event payloads:
 *
 * - an **event inclusion proof** (`eventHash`, `path`, `txHash`, optionally
 *   `merkleRoot` and `batchId`): checked against the root anchored on
 *   Stellar (BE-136);
 * - a **trust proof bundle** as returned by `GET /users/:id/trust` (`version`,
 *   `userId`, `score`, `eventIds`, `proofs`, `rootHash`, ...).
 */
export class VerifyProofDto {
  @ApiPropertyOptional({
    description:
      'Inclusion proof: SHA-256 hash of the event (32-byte hex). Its presence selects inclusion-proof verification.',
    pattern: '^[a-f0-9]{64}$',
  })
  @ValidateIf(isInclusionProof)
  @IsString()
  @Matches(HEX_32)
  eventHash?: string;

  @ApiPropertyOptional({
    type: [MerklePathStepDto],
    description: 'Inclusion proof: sibling hashes from the leaf up to the root',
  })
  @ValidateIf(isInclusionProof)
  @IsArray()
  @ArrayMaxSize(64)
  @ValidateNested({ each: true })
  @Type(() => MerklePathStepDto)
  path?: MerklePathStepDto[];

  @ApiPropertyOptional({
    description:
      'Inclusion proof: hash of the Stellar transaction that anchored the batch',
    pattern: '^[a-f0-9]{64}$',
  })
  @ValidateIf(isInclusionProof)
  @IsString()
  @Matches(HEX_32)
  txHash?: string;

  @ApiPropertyOptional({
    description:
      'Inclusion proof: the batch root the proof claims; rejected if the path does not lead to it',
    pattern: '^[a-f0-9]{64}$',
  })
  @IsOptional()
  @IsString()
  @Matches(HEX_32)
  merkleRoot?: string;

  @ApiPropertyOptional({
    description:
      'Inclusion proof: anchor batch id, to match only the `petad:v1:<batchId>` manage_data entry',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9-]{1,55}$/)
  batchId?: string;

  @ApiPropertyOptional({ description: 'Trust bundle: proof format version' })
  @ValidateIf(isTrustBundle)
  @IsString()
  version?: string;

  @ApiPropertyOptional({ description: 'Trust bundle: subject user id' })
  @ValidateIf(isTrustBundle)
  @IsString()
  userId?: string;

  @ApiPropertyOptional({
    description: 'Trust bundle: scoring algorithm version',
  })
  @ValidateIf(isTrustBundle)
  @IsString()
  algorithmVersion?: string;

  @ApiPropertyOptional({ description: 'Trust bundle: score (0-100)' })
  @ValidateIf(isTrustBundle)
  @IsNumber()
  @Min(0)
  @Max(100)
  score?: number;

  @ApiPropertyOptional({
    type: [String],
    description: 'Trust bundle: event ids',
  })
  @ValidateIf(isTrustBundle)
  @IsArray()
  @IsString({ each: true })
  eventIds?: string[];

  @ApiPropertyOptional({
    type: [TrustProofEntryDto],
    description: 'Trust bundle: per-event hashes',
  })
  @ValidateIf(isTrustBundle)
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TrustProofEntryDto)
  proofs?: TrustProofEntryDto[];

  @ApiPropertyOptional({ description: 'Trust bundle: root hash (32-byte hex)' })
  @ValidateIf(isTrustBundle)
  @IsString()
  @Matches(HEX_32)
  rootHash?: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Trust bundle: latest anchor batch',
  })
  @IsOptional()
  @IsString()
  anchoredThrough?: string | null;
}
