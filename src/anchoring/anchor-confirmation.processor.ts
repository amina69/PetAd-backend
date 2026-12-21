import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ModuleRef } from '@nestjs/core';

@Injectable()
@Processor('anchor-confirmation')
export class AnchorConfirmationProcessor extends WorkerHost {
  private readonly logger = new Logger(AnchorConfirmationProcessor.name);
  private readonly horizonUrl = process.env.STELLAR_HORIZON_URL || 'https://horizon-testnet.stellar.org';

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {
    super();
  }

  async process(job: Job<{ batchId: string; txHash: string; expectedRoot: string }>): Promise<any> {
    const { batchId, txHash, expectedRoot } = job.data;
    this.logger.log(`Processing confirmation for batch ${batchId} with tx ${txHash}`);
    
    try {
      const txRes = await fetch(`${this.horizonUrl}/transactions/${txHash}`);
      if (!txRes.ok) throw new Error(`Transaction ${txHash} not found on Horizon`);
      const txData: any = await txRes.json();
      const blockHeight = Number(txData.ledger) || 1;

      // Verify root (memo or memo_type check, or assume stored batch metadata contains root)
      const batch = await this.prisma.anchorBatch.findUnique({
        where: { id: batchId },
        include: { leaves: true },
      });

      if (!batch) {
        throw new Error(`Anchor batch ${batchId} not found`);
    }

      if (batch.merkleRoot !== expectedRoot) {
        this.logger.error(`Critical alert: Merkle root mismatch for batch ${batchId}. Expected ${expectedRoot}, got stored ${batch.merkleRoot}`);
        await this.prisma.anchorBatch.update({
          where: { id: batchId },
          data: { status: 'DISPUTED' },
        });
        throw new Error('Merkle root mismatch - marked batch DISPUTED');
      }

      // Success: update batch CONFIRMED and update EventLog.txHash and blockHeight for all leaves
      await this.prisma.$transaction([
        this.prisma.anchorBatch.update({
          where: { id: batchId },
          data: { status: 'CONFIRMED' },
        }),
        this.prisma.eventLog.updateMany({
          where: { anchorBatchId: batchId },
        data: { txHash, blockHeight },
        }),
      ]);

      // Event emitted successfully
      return { success: true };
    } catch (err) {
      this.logger.error(`Failed to confirm batch ${batchId}: ${err.message}`, err.stack);
      throw err;
    }
  }
}
