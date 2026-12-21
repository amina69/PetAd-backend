import { Process, Processor } from '@nestjs/bull';
import type { Job } from 'bull';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { StellarService } from './stellar.service';
import { EventType } from '@prisma/client';
import { Logger } from '@nestjs/common';

@Processor('anchoring-confirmations')
export class AnchorConfirmationProcessor {
  private readonly logger = new Logger(AnchorConfirmationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stellarService: StellarService,
    private readonly eventsService: EventsService,
  ) {}

  @Process('confirm-batch')
  async handleConfirmation(job: Job<{ batchId: string }>) {
    const { batchId } = job.data;
    const batch = await this.prisma.anchoringBatch.findUnique({
        where: { id: batchId },
      });
    if (!batch) return;

    const chainData = await this.stellarService.verifyBatch(batch.merkleRoot);
    if (!chainData || chainData.merkleRoot !== batch.merkleRoot) {
      await this.prisma.anchoringBatch.update({
        where: { id: batchId },
        data: { status: 'DISPUTED' },
      });
      this.logger.error(`Critical root mismatch for batch ${batchId}`);
      throw new Error(`Root mismatch for batch ${batchId}`);
    }

    await this.prisma.anchoringBatch.update({
          where: { id: batchId },
      data: {
        status: 'CONFIRMED',
        txHash: chainData.txHash,
        blockHeight: chainData.blockHeight,
      },
    });

    await this.prisma.eventLog.updateMany({
      where: { batchId },
      data: {
        txHash: chainData.txHash,
        blockHeight: chainData.blockHeight,
      },
    });

    await this.eventsService.logEvent({
      aggregateId: batchId,
      entityType: 'ANCHORING',
      eventType: EventType.EVENTS_ANCHORED,
      txHash: chainData.txHash,
      blockHeight: chainData.blockHeight,
      payload: { merkleRoot: batch.merkleRoot },
    });
  }

  async processBatchConfirmation(batchId: string, txHash: string, blockHeight: number, expectedRoot: string) {
    const batch = await this.prisma.anchoringBatch.findUnique({
      where: { id: batchId },
    });
    if (!batch) throw new Error('Batch not found');

    if (batch.merkleRoot !== expectedRoot) {
      await this.prisma.anchoringBatch.update({
        where: { id: batchId },
          data: { status: 'DISPUTED' },
        });
      throw new Error('Root mismatch');
      }

    await this.prisma.anchoringBatch.update({
        where: { id: batchId },
      data: {
        status: 'CONFIRMED',
        txHash,
        blockHeight,
      },
    });

    await this.prisma.eventLog.updateMany({
          where: { batchId },
        data: {
        txHash,
        blockHeight,
        },
    });

    await this.eventsService.logEvent({
      aggregateId: batchId,
      entityType: 'ANCHORING',
      eventType: EventType.EVENTS_ANCHORED,
      txHash,
      blockHeight,
      payload: { merkleRoot: batch.merkleRoot },
    });
  }
}
