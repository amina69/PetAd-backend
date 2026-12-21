import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EventType } from '@prisma/client';
import { EventsService } from '../events/events.service';

@Injectable()
export class AnchorConfirmationProcessor {
  private readonly logger = new Logger(AnchorConfirmationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventsService: EventsService,
  ) {}

  async processBatchConfirmation(
    batchId: string,
    txHash: string,
    blockHeight: number,
    merkleRoot: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx: any) => {
      const batch = await tx.anchoringBatch.findUnique({
        where: { id: batchId },
      });

      if (!batch) {
        throw new Error(`Batch not found: ${batchId}`);
    }

      if (batch.merkleRoot !== merkleRoot) {
        this.logger.error(`Root mismatch for batch ${batchId}: expected ${batch.merkleRoot}, got ${merkleRoot}`);
        await tx.anchoringBatch.update({
          where: { id: batchId },
          data: { status: 'DISPUTED' },
        });
        throw new Error(`Root mismatch: expected ${batch.merkleRoot}, got ${merkleRoot}`);
      }

      await tx.anchoringBatch.update({
          where: { id: batchId },
        data: {
          status: 'CONFIRMED',
          txHash,
          blockHeight,
        },
      });

      await tx.eventLog.updateMany({
        where: { batchId: batchId },
        data: {
          txHash,
          blockHeight,
        },
      });

      await this.eventsService.logEvent({
        eventType: EventType.EVENTS_ANCHORED as any,
        aggregateId: batchId,
        txHash,
        blockHeight,
        payload: { batchId, merkleRoot },
      });
    });
  }
}
