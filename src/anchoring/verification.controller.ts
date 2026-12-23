import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators/public.decorator';
import { TrustProofDto } from '../trust/dto/trust.dto';
import { TrustProofService } from '../trust/trust-proof.service';
import {
  AnchorProofVerificationService,
  ProofVerificationResult,
} from './anchor-proof-verification.service';
import {
  isInclusionProof,
  TRUST_BUNDLE_FIELDS,
  VerifyProofDto,
} from './dto/verify-proof.dto';

@ApiTags('Trust')
@Controller('verify')
export class VerificationController {
  constructor(
    private readonly anchors: AnchorProofVerificationService,
    private readonly proofs: TrustProofService,
  ) {}

  @Post('proof')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify a proof without revealing payloads',
    description:
      'Unauthenticated and rate limited. Send an event inclusion proof ' +
      '(eventHash, path, txHash) to check it against the Merkle root anchored ' +
      'on Stellar, or a trust proof bundle from GET /users/:id/trust. Only ' +
      'hashes are accepted and returned; a body carrying any other field ' +
      '(such as an event payload) is rejected. Answers are cached briefly.',
  })
  @ApiOkResponse({
    description:
      '{ valid, reason?, anchoredAt, txHash, explorerUrl } — the last three are set only for a valid inclusion proof',
  })
  @ApiBadRequestResponse({ description: 'Malformed or mixed proof' })
  @ApiServiceUnavailableResponse({
    description: 'Stellar network unreachable or anchoring not configured',
  })
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  verify(@Body() dto: VerifyProofDto): Promise<ProofVerificationResult> {
    if (!isInclusionProof(dto)) {
      return this.proofs.verify(dto as TrustProofDto);
    }

    const mixed = TRUST_BUNDLE_FIELDS.filter(
      (field) => dto[field] !== undefined,
    );
    if (mixed.length > 0) {
      throw new BadRequestException(
        `An inclusion proof cannot carry trust bundle fields: ${mixed.join(', ')}`,
      );
    }

    return this.anchors.verify({
      eventHash: dto.eventHash as string,
      path: dto.path ?? [],
      txHash: dto.txHash as string,
      merkleRoot: dto.merkleRoot,
      batchId: dto.batchId,
    });
  }
}
