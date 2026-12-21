import { Test, TestingModule } from '@nestjs/testing';
import { AnchorConfirmationProcessor } from './anchor-confirmation.processor';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';

describe('AnchorConfirmationProcessor', () => {
  let processor: AnchorConfirmationProcessor;
  const mockPrisma = {
    anchoringBatch: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    eventLog: {
      updateMany: jest.fn(),
    },
    $transaction: jest.fn((cb) => cb(mockPrisma)),
  };
  const mockEventsService = {
    logEvent: jest.fn(),
  };
  const mockStellarService = {
    verifyBatch: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnchorConfirmationProcessor,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: EventsService, useValue: mockEventsService },
        { provide: StellarService, useValue: mockStellarService },
      ],
    }).compile();

    processor = module.get<AnchorConfirmationProcessor>(AnchorConfirmationProcessor);
  });

  it('confirms batch, updates leaves, and logs EVENTS_ANCHORED', async () => {
    mockPrisma.anchoringBatch.findUnique.mockResolvedValue({ id: 'batch-1', merkleRoot: 'root-123' });
    await processor.processBatchConfirmation('batch-1', 'tx-abc', 100, 'root-123');

    expect(mockPrisma.anchoringBatch.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'batch-1' },
        data: { status: 'CONFIRMED', txHash: 'tx-abc', blockHeight: 100 },
      }),
    );
    expect(mockPrisma.eventLog.updateMany).toHaveBeenCalled();
    expect(mockEventsService.logEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        aggregateId: 'batch-1',
        entityType: 'ANCHORING',
        txHash: 'tx-abc',
        blockHeight: 100,
      }),
    );
  });

  it('marks batch DISPUTED and throws on root mismatch', async () => {
    mockPrisma.anchoringBatch.findUnique.mockResolvedValue({ id: 'batch-1', merkleRoot: 'root-abc' });

    await expect(
      processor.processBatchConfirmation('batch-1', 'tx-abc', 100, 'root-xyz'),
    ).rejects.toThrow(/Root mismatch/);

    expect(mockPrisma.anchoringBatch.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'batch-1' },
        data: { status: 'DISPUTED' },
      }),
    );
  });
});
