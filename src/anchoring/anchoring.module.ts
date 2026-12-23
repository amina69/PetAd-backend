import { Module } from '@nestjs/common';
import { TrustModule } from '../trust/trust.module';
import {
  ANCHOR_CHAIN_READER,
  HorizonAnchorChainReader,
} from './anchor-chain.reader';
import { AnchorProofVerificationService } from './anchor-proof-verification.service';
import { VerificationController } from './verification.controller';

@Module({
  imports: [TrustModule],
  controllers: [VerificationController],
  providers: [
    HorizonAnchorChainReader,
    { provide: ANCHOR_CHAIN_READER, useExisting: HorizonAnchorChainReader },
    AnchorProofVerificationService,
  ],
  exports: [AnchorProofVerificationService],
})
export class AnchoringModule {}
