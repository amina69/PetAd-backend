import { Processor, Process } from '@nestjs/bull';
import { Job } from 'bull';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StellarService } from './stellar.service';

@Injectable()
@Processor('anchor-confirmation')
export class AnchorConfirmationProcessor {
  private readonly logger = new Logger(AnchorConfirmationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stellar: StellarService,
  ) {}

  @Process()
  async handleConfirmation(job: Job<{ batchId: string }>) {
    const { batchId } = job.data;
    const batch = await this.prisma.anchorBatch.findUnique({
        where: { id: batchId },
      include: { leaves: true },
      });

      if (!batch) {
      this.logger.error(`Batch ${batchId} not found`);
      return;
    }

    try {
      const txDetails = await this.stellar.getTransactionDetails(batch.txHash);
      if (!txDetails || txDetails.root !== batch.rootHash) {
        this.logger.error(`Critical alert: Root mismatch for batch ${batchId}`);
        await this.prisma.anchorBatch.update({
          where: { id: batchId },
          data: { status: 'DISPUTED' },
        });
        return;
      }

      await this.prisma.$transaction([
        this.prisma.anchorBatch.update({
        where: { id: batchId },
          data: { status: 'CONFIRMED' },
        }),
        this.prisma.eventLog.updateMany({
          where: { batchId },
        data: {
            txHash: batch.txHash,
            blockHeight: txDetails.blockHeight,
        },
        }),
      ]);

      this.logger.log(`Batch ${batchId} events anchored successfully`);
    } catch (error) {
      this.logger.error(`Failed to confirm batch ${batchId}`, error);
      throw error;
    }
  }
}
