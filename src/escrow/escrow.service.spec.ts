import { Test, TestingModule } from '@nestjs/testing';
import { EscrowService } from './escrow.service';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { NotFoundException } from '@nestjs/common';
import { AdoptionStateMachine } from '../adoption/services/adoption-state-machine.service';
import { PetAvailabilityService } from '../pets/services/pet-availability.service';
import { PetStatus } from '../common/enums/pet-status.enum';
import {
  EscrowStatus,
  AdoptionStatus,
  EventType,
  EventEntityType,
} from '@prisma/client';
import { FeeCalculationService } from '../payments/fees/fee-calculation.service';
import { FeeScheduleService } from '../payments/fees/fee-schedule.service';
import { PaymentLedgerService } from '../payments/ledger/payment-ledger.service';
import {
  EscrowInvalidTransitionException,
  EscrowStateMachine,
} from './escrow-state-machine';

type MockMethod = jest.Mock<Promise<unknown>, unknown[]>;

interface MockPrisma {
  escrow: {
    create: MockMethod;
    findUnique: MockMethod;
    update: MockMethod;
    updateMany: MockMethod;
    findUniqueOrThrow: MockMethod;
  };
  eventLog: { create: MockMethod };
  adoption: { update: MockMethod };
  pet: { update: MockMethod };
  $transaction: jest.Mock<
    Promise<unknown>,
    [(tx: MockPrisma) => Promise<unknown>]
  >;
}

describe('EscrowService', () => {
  let service: EscrowService;

  const mockPrismaService: MockPrisma = {
    escrow: {
      create: jest.fn<Promise<unknown>, unknown[]>(),
      findUnique: jest.fn<Promise<unknown>, unknown[]>(),
      update: jest.fn<Promise<unknown>, unknown[]>(),
      updateMany: jest.fn<Promise<unknown>, unknown[]>(),
      findUniqueOrThrow: jest.fn<Promise<unknown>, unknown[]>(),
    },
    eventLog: {
      create: jest.fn<Promise<unknown>, unknown[]>(),
    },
    adoption: {
      update: jest.fn<Promise<unknown>, unknown[]>(),
    },
    pet: {
      update: jest.fn<Promise<unknown>, unknown[]>(),
    },
    $transaction: jest.fn(
      async (callback: (tx: MockPrisma) => Promise<unknown>) =>
        callback(mockPrismaService),
    ),
  };

  const mockEventsService = {
    logEvent: jest.fn(),
  };

  const mockAdoptionStateMachine = {
    assertValidTransition: jest.fn(),
    canTransition: jest.fn(),
  };

  const mockPetAvailabilityService = {
    transition: jest.fn().mockResolvedValue(PetStatus.ADOPTED),
  };

  const mockFeeCalculation = {
    resolveForAgreement: jest.fn().mockResolvedValue({
      id: 'schedule-1',
      version: 1,
    }),
    calculate: jest.fn().mockReturnValue({
      total: 5,
      currency: 'XLM',
      platformFee: 5,
      scheduleVersion: 1,
    }),
  };

  const mockFeeSchedules = {
    findEffective: jest.fn().mockResolvedValue({ id: 'schedule-1' }),
  };

  const mockLedger = {
    recordFee: jest.fn(),
    recordRefund: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockFeeCalculation.resolveForAgreement.mockResolvedValue({
      id: 'schedule-1',
      version: 1,
    });
    mockFeeCalculation.calculate.mockReturnValue({
      total: 5,
      currency: 'XLM',
      platformFee: 5,
      scheduleVersion: 1,
    });
    mockFeeSchedules.findEffective.mockResolvedValue({ id: 'schedule-1' });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EscrowService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: EventsService, useValue: mockEventsService },
        { provide: AdoptionStateMachine, useValue: mockAdoptionStateMachine },
        {
          provide: PetAvailabilityService,
          useValue: mockPetAvailabilityService,
        },
        { provide: FeeCalculationService, useValue: mockFeeCalculation },
        { provide: FeeScheduleService, useValue: mockFeeSchedules },
        { provide: PaymentLedgerService, useValue: mockLedger },
        EscrowStateMachine,
      ],
    }).compile();

    service = module.get<EscrowService>(EscrowService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('releaseEscrow', () => {
    const escrowId = 'escrow-123';
    const txHash = 'tx-hash-abc';

    it('should throw NotFoundException if escrow does not exist', async () => {
      mockPrismaService.escrow.findUnique.mockResolvedValueOnce(null);

      await expect(service.releaseEscrow(escrowId, txHash)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should release escrow and not update adoption if no adoption is attached', async () => {
      const mockEscrow = {
        id: escrowId,
        amount: 100,
        status: EscrowStatus.FUNDED,
      };

      mockPrismaService.escrow.findUnique.mockResolvedValueOnce(mockEscrow);
      mockPrismaService.escrow.updateMany.mockResolvedValueOnce({ count: 1 });
      mockPrismaService.escrow.findUniqueOrThrow.mockResolvedValueOnce({
        ...mockEscrow,
        status: EscrowStatus.RELEASED,
      });

      const result = await service.releaseEscrow(escrowId, txHash);

      // Compare-and-set on the status that was read.
      expect(mockPrismaService.escrow.updateMany).toHaveBeenCalledWith({
        where: { id: escrowId, status: EscrowStatus.FUNDED },
        data: { status: EscrowStatus.RELEASED, releaseTxHash: txHash },
      });

      // Recorded in the same transaction as the status change.
      expect(mockPrismaService.eventLog.create).toHaveBeenCalledWith({
        data: {
          entityType: EventEntityType.ESCROW,
          entityId: escrowId,
          eventType: EventType.ESCROW_RELEASED,
          actorId: null,
          txHash,
          payload: {
            amount: 100,
            escrowId,
            fromStatus: EscrowStatus.FUNDED,
            toStatus: EscrowStatus.RELEASED,
          },
        },
      });
      expect(mockEventsService.logEvent).not.toHaveBeenCalledWith(
        expect.objectContaining({ entityType: EventEntityType.ESCROW }),
      );

      expect(mockPrismaService.adoption.update).not.toHaveBeenCalled();
      expect(mockLedger.recordFee).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 5,
          currency: 'XLM',
          escrowId,
        }),
        mockPrismaService,
      );
      expect(result.status).toBe(EscrowStatus.RELEASED);
    });

    it('should release escrow and update adoption and pet if adoption is attached', async () => {
      const mockAdoption = {
        id: 'adoption-123',
        petId: 'pet-123',
        adopterId: 'adopter-123',
        status: AdoptionStatus.ESCROW_FUNDED,
      };

      const mockEscrow = {
        id: escrowId,
        amount: 100,
        status: EscrowStatus.FUNDED,
        adoption: mockAdoption,
      };

      mockPrismaService.escrow.findUnique.mockResolvedValueOnce(mockEscrow);
      mockPrismaService.escrow.updateMany.mockResolvedValueOnce({ count: 1 });
      mockPrismaService.escrow.findUniqueOrThrow.mockResolvedValueOnce({
        ...mockEscrow,
        status: EscrowStatus.RELEASED,
      });

      const result = await service.releaseEscrow(escrowId, txHash);

      expect(
        mockAdoptionStateMachine.assertValidTransition,
      ).toHaveBeenCalledWith(
        AdoptionStatus.ESCROW_FUNDED,
        AdoptionStatus.COMPLETED,
      );

      expect(mockPetAvailabilityService.transition).toHaveBeenCalledWith(
        mockAdoption.petId,
        PetStatus.ADOPTED,
        mockPrismaService,
      );

      expect(mockPrismaService.adoption.update).toHaveBeenCalledWith({
        where: { id: mockAdoption.id },
        data: { status: AdoptionStatus.COMPLETED },
      });

      expect(mockPrismaService.pet.update).toHaveBeenCalledWith({
        where: { id: mockAdoption.petId },
        data: { currentOwnerId: mockAdoption.adopterId },
      });

      expect(mockEventsService.logEvent).toHaveBeenCalledWith({
        entityType: EventEntityType.ADOPTION,
        entityId: mockAdoption.id,
        eventType: EventType.ADOPTION_COMPLETED,
        payload: { escrowId, petId: mockAdoption.petId },
      });

      expect(result.status).toBe(EscrowStatus.RELEASED);
    });
  });
  describe('transitions the state machine refuses', () => {
    const escrowId = 'escrow-123';

    it('does not release an escrow that was never funded', async () => {
      mockPrismaService.escrow.findUnique.mockResolvedValueOnce({
        id: escrowId,
        amount: 100,
        status: EscrowStatus.CREATED,
      });

      await expect(service.releaseEscrow(escrowId)).rejects.toBeInstanceOf(
        EscrowInvalidTransitionException,
      );
      expect(mockPrismaService.escrow.updateMany).not.toHaveBeenCalled();
      expect(mockLedger.recordFee).not.toHaveBeenCalled();
      expect(mockPrismaService.eventLog.create).not.toHaveBeenCalled();
    });

    it('does not refund an escrow that is already released', async () => {
      mockPrismaService.escrow.findUnique.mockResolvedValueOnce({
        id: escrowId,
        amount: 100,
        status: EscrowStatus.RELEASED,
      });

      await expect(service.refundEscrow(escrowId)).rejects.toMatchObject({
        code: 'ESCROW_INVALID_TRANSITION',
      });
      expect(mockLedger.recordRefund).not.toHaveBeenCalled();
    });

    it('reports a concurrent change instead of overwriting it', async () => {
      mockPrismaService.escrow.findUnique
        .mockResolvedValueOnce({
          id: escrowId,
          amount: 100,
          status: EscrowStatus.FUNDED,
        })
        // Re-read after the compare-and-set found nothing to update.
        .mockResolvedValueOnce({ status: EscrowStatus.REFUNDED });
      mockPrismaService.escrow.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(service.releaseEscrow(escrowId)).rejects.toMatchObject({
        code: 'ESCROW_INVALID_TRANSITION',
        fromStatus: EscrowStatus.REFUNDED,
      });
      expect(mockPrismaService.eventLog.create).not.toHaveBeenCalled();
      expect(mockLedger.recordFee).not.toHaveBeenCalled();
    });

    it('resolves only a disputed escrow', async () => {
      mockPrismaService.escrow.findUnique.mockResolvedValueOnce({
        id: escrowId,
        status: EscrowStatus.FUNDED,
        adoption: null,
      });

      await expect(
        service.resolveDispute(escrowId, 'RELEASED'),
      ).rejects.toBeInstanceOf(EscrowInvalidTransitionException);
      expect(mockPrismaService.escrow.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('dispute and funding transitions', () => {
    const escrowId = 'escrow-123';

    it('marks a created escrow funded', async () => {
      mockPrismaService.escrow.findUnique.mockResolvedValueOnce({
        id: escrowId,
        amount: 100,
        status: EscrowStatus.CREATED,
      });
      mockPrismaService.escrow.updateMany.mockResolvedValueOnce({ count: 1 });
      mockPrismaService.escrow.findUniqueOrThrow.mockResolvedValueOnce({
        id: escrowId,
        status: EscrowStatus.FUNDED,
      });

      const result = await service.markFunded(escrowId, 'tx-fund');

      expect(mockPrismaService.escrow.updateMany).toHaveBeenCalledWith({
        where: { id: escrowId, status: EscrowStatus.CREATED },
        data: { status: EscrowStatus.FUNDED, fundingTxHash: 'tx-fund' },
      });
      expect(mockPrismaService.eventLog.create.mock.calls[0][0]).toMatchObject({
        data: { eventType: EventType.ESCROW_FUNDED, txHash: 'tx-fund' },
      });
      expect(result.status).toBe(EscrowStatus.FUNDED);
    });

    it('opens a dispute on a funded escrow and records DISPUTE_OPENED', async () => {
      mockPrismaService.escrow.findUnique.mockResolvedValueOnce({
        id: escrowId,
        status: EscrowStatus.FUNDED,
        adoption: { id: 'adoption-1' },
      });
      mockPrismaService.escrow.updateMany.mockResolvedValueOnce({ count: 1 });
      mockPrismaService.escrow.findUniqueOrThrow.mockResolvedValueOnce({
        id: escrowId,
        status: EscrowStatus.DISPUTED,
      });

      await service.openDispute(escrowId, 'not as described');

      expect(mockPrismaService.eventLog.create.mock.calls[0][0]).toMatchObject({
        data: {
          eventType: EventType.DISPUTE_OPENED,
          payload: {
            adoptionId: 'adoption-1',
            reason: 'not as described',
            toStatus: EscrowStatus.DISPUTED,
          },
        },
      });
    });

    it('resolves a dispute with ESCROW_REFUNDED, which replay reads, and DISPUTE_RESOLVED', async () => {
      mockPrismaService.escrow.findUnique.mockResolvedValueOnce({
        id: escrowId,
        status: EscrowStatus.DISPUTED,
        adoption: null,
      });
      mockPrismaService.escrow.updateMany.mockResolvedValueOnce({ count: 1 });
      mockPrismaService.escrow.findUniqueOrThrow.mockResolvedValueOnce({
        id: escrowId,
        status: EscrowStatus.REFUNDED,
      });

      await service.resolveDispute(escrowId, 'REFUNDED');

      const events = mockPrismaService.eventLog.create.mock.calls.map(
        ([arg]) => (arg as { data: { eventType: EventType } }).data.eventType,
      );
      expect(events).toEqual([
        EventType.ESCROW_REFUNDED,
        EventType.DISPUTE_RESOLVED,
      ]);
    });
  });

  describe('settleIfFunded', () => {
    it('leaves an unfunded escrow alone: there is nothing to settle', async () => {
      mockPrismaService.escrow.findUnique.mockResolvedValueOnce({
        status: EscrowStatus.CREATED,
      });

      await expect(
        service.settleIfFunded('escrow-1', 'REFUNDED'),
      ).resolves.toBeNull();
      expect(mockPrismaService.escrow.updateMany).not.toHaveBeenCalled();
      expect(mockLedger.recordRefund).not.toHaveBeenCalled();
    });

    it('refunds a funded escrow', async () => {
      mockPrismaService.escrow.findUnique
        .mockResolvedValueOnce({ status: EscrowStatus.FUNDED })
        .mockResolvedValueOnce({
          id: 'escrow-1',
          amount: 40,
          assetCode: 'XLM',
          status: EscrowStatus.FUNDED,
        });
      mockPrismaService.escrow.updateMany.mockResolvedValueOnce({ count: 1 });
      mockPrismaService.escrow.findUniqueOrThrow.mockResolvedValueOnce({
        id: 'escrow-1',
        status: EscrowStatus.REFUNDED,
      });

      const result = await service.settleIfFunded('escrow-1', 'REFUNDED');

      expect(result?.status).toBe(EscrowStatus.REFUNDED);
      expect(mockLedger.recordRefund).toHaveBeenCalled();
    });
  });
});
