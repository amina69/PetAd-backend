import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { EventType, EventEntityType } from '@prisma/client';

@Injectable()
export class AnchorConfirmationProcessor {
  private readonly logger = new Logger(AnchorConfirmationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventsService: EventsService,
  ) {}

  async processBatchConfirmation(batchId: string, txHash: string, blockHeight: number, expectedRoot: string): Promise<void> {
    const batch = await (this.prisma as any).anchoringBatch?.findUnique?.({ where: { id: batchId } });
    
    // Verify stored root against Horizon / expected root
    if (batch && batch.merkleRoot && batch.merkleRoot !== expectedRoot) {
      this.logger.error(`CRITICAL: Root mismatch for anchoring batch ${batchId}! Expected ${expectedRoot}, got ${batch.merkleRoot}`);
      await (this.prisma as any).anchoringBatch?.update?.({
        where: { id: batchId },
        data: { status: 'DISPUTED' },
      });
      throw new Error(`Root mismatch for batch ${batchId}`);
    }

    await this.prisma.$transaction(async (tx) => {
      if ((tx as any).anchoringBatch) {
        await (tx as any).anchoringBatch.update({
          where: { id: batchId },
          data: { status: 'CONFIRMED', txHash, blockHeight },
        });
      }

      await tx.eventLog.updateMany({
        where: { metadata: { path: ['batchId'], equals: batchId } },
        data: { txHash, blockHeight },
      });
    });

    await this.eventsService.logEvent({
      entityType: EventEntityType.ESCROW,
      entityId: batchId,
      eventType: 'EVENTS_ANCHORED' as EventType,
      txHash,
      blockHeight,
      payload: { batchId, txHash, blockHeight, root: expectedRoot },
    });

    this.logger.log(`Anchoring batch ${batchId} confirmed successfully.`);
  }
}
