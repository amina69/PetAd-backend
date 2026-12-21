import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { EventType } from '@prisma/client';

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
    horizonRoot: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const batch = await tx.anchoringBatch.findUnique({
        where: { id: batchId },
      });

      if (!batch) {
        throw new Error(`Anchoring batch ${batchId} not found`);
    }

      if (batch.merkleRoot !== horizonRoot) {
        this.logger.error(
          `Root mismatch for batch ${batchId}: stored=${batch.merkleRoot}, horizon=${horizonRoot}`,
        );
        await tx.anchoringBatch.update({
          where: { id: batchId },
          data: { status: 'DISPUTED' },
        });
        throw new Error(`Root mismatch: expected ${batch.merkleRoot}, got ${horizonRoot}`);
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
        where: { anchoringBatchId: batchId },
        data: {
          txHash,
          blockHeight,
        },
      });

      await this.eventsService.logEvent({
        entityType: 'ANCHORING',
        aggregateId: batchId,
        eventType: EventType.EVENTS_ANCHORED,
        payload: { merkleRoot: horizonRoot },
        txHash,
        blockHeight,
      });
    });
  }
}
