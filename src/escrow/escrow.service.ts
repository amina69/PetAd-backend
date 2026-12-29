import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import {
  EscrowStatus,
  AdoptionStatus,
  EventEntityType,
  EventType,
  Prisma,
} from '@prisma/client';
import { AdoptionStateMachine } from '../adoption/services/adoption-state-machine.service';
import { PetAvailabilityService } from '../pets/services/pet-availability.service';
import { PetStatus } from '../common/enums/pet-status.enum';
import { FeeCalculationService } from '../payments/fees/fee-calculation.service';
import { FeeScheduleService } from '../payments/fees/fee-schedule.service';
import { PaymentLedgerService } from '../payments/ledger/payment-ledger.service';
import {
  EscrowInvalidTransitionException,
  EscrowStateMachine,
} from './escrow-state-machine';

@Injectable()
export class EscrowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly adoptionStateMachine: AdoptionStateMachine,
    private readonly petAvailabilityService: PetAvailabilityService,
    private readonly feeCalculation: FeeCalculationService,
    private readonly feeSchedules: FeeScheduleService,
    private readonly ledger: PaymentLedgerService,
    private readonly stateMachine: EscrowStateMachine,
  ) {}

  async createEscrow(amount: number, tx?: Prisma.TransactionClient) {
    const prismaClient = tx || this.prisma;

    // Generate Stellar keypair placeholders
    // In a real implementation, this would use the Stellar SDK
    const stellarPublicKey = `ESCROW_${Date.now()}_${Math.random().toString(36).substring(7)}`;
    const stellarSecretEncrypted = `ENCRYPTED_SECRET_${Date.now()}`;

    // Pin the fee version now so later schedule changes cannot alter this
    // agreement's settlement. Legacy databases may have no schedule yet.
    const schedule = await this.feeSchedules.findEffective(new Date());

    return prismaClient.escrow.create({
      data: {
        stellarPublicKey,
        stellarSecretEncrypted,
        amount,
        status: 'CREATED',
        feeScheduleId: schedule?.id ?? null,
      },
    });
  }

async verifyNoOpenDispute(escrowId: string): Promise<boolean> {
    const escrow = await this.prisma.escrow.findUnique({
      where: { id: escrowId },
    });
    if (!escrow) {
      throw new NotFoundException('Escrow not found');
    }
    if (escrow.status === EscrowStatus.DISPUTED) {
      console.warn(`Escrow ${escrowId} settlement blocked due to open dispute.`);
      return false;
    }
    return true;
  }

  async releaseEscrow(
    escrowId: string,
    txHash?: string,
    options?: { viaDisputeResolution?: boolean },
  ) {
    const canSettle = await this.verifyNoOpenDispute(escrowId);
    if (!canSettle) {
      throw new Error(`Settlement blocked for escrow ${escrowId}: Open dispute exists`);
    }
    return this.prisma.$transaction(async (tx) => {
      const escrow = await tx.escrow.findUnique({
        where: { id: escrowId },
        include: { adoption: { include: { pet: true } } },
      });

      if (!escrow) {
        throw new NotFoundException('Escrow not found');
      }

      // 1. Update Escrow Status (guarded, and evented, by the state machine)
      const updatedEscrow = await this.stateMachine.transition(tx, {
        escrowId,
        from: escrow.status,
        to: EscrowStatus.RELEASED,
        data: { releaseTxHash: txHash },
        txHash,
        payload: { amount: Number(escrow.amount) },
      });

      const schedule = await this.feeCalculation.resolveForAgreement(
        escrow.feeScheduleId,
        escrow.createdAt,
      );
      const settlement = this.feeCalculation.calculate({
        schedule,
        amount: Number(escrow.amount),
        currency: escrow.assetCode,
        species: escrow.adoption?.pet?.species,
      });
      await this.ledger.recordFee(
        {
          amount: settlement.total,
          currency: settlement.currency,
          escrowId,
          feeScheduleId: schedule.id,
          occurredAt: new Date(),
          metadata: settlement as unknown as Record<string, unknown>,
        },
        tx,
      );

      // 2. If escrow is tied to an Adoption, update Adoption and Pet
      if (escrow.adoption) {
        const adoption = escrow.adoption;

        // Enforce state machine: ensure adoption is in ESCROW_FUNDED before completing
        this.adoptionStateMachine.assertValidTransition(
          adoption.status,
          AdoptionStatus.COMPLETED,
        );

        await this.petAvailabilityService.transition(
          adoption.petId,
          PetStatus.ADOPTED,
          tx,
        );

        await tx.adoption.update({
          where: { id: adoption.id },
          data: { status: AdoptionStatus.COMPLETED },
        });

        await tx.pet.update({
          where: { id: adoption.petId },
          data: {
            currentOwnerId: adoption.adopterId,
          },
        });

        await this.events.logEvent({
          entityType: EventEntityType.ADOPTION,
          entityId: adoption.id,
          eventType: EventType.ADOPTION_COMPLETED,
          payload: { escrowId, petId: adoption.petId },
        });
      }

      return updatedEscrow;
    });
  }

  /**
   * Records that the escrow's deposit arrived: CREATED → FUNDED.
   */
  async markFunded(escrowId: string, txHash?: string, actorId?: string) {
    return this.prisma.$transaction(async (tx) => {
      const escrow = await tx.escrow.findUnique({ where: { id: escrowId } });
      if (!escrow) {
        throw new NotFoundException('Escrow not found');
      }
      return this.stateMachine.transition(tx, {
        escrowId,
        from: escrow.status,
        to: EscrowStatus.FUNDED,
        data: { fundingTxHash: txHash ?? null },
        txHash,
        actorId,
        payload: { amount: Number(escrow.amount) },
      });
    });
  }

  async openDispute(escrowId: string, reason?: string) {
    return this.prisma.$transaction(async (tx) => {
      const escrow = await tx.escrow.findUnique({
        where: { id: escrowId },
        include: { adoption: true },
      });

      if (!escrow) {
        throw new NotFoundException('Escrow not found');
      }

      // FUNDED → DISPUTED records DISPUTE_OPENED.
      return this.stateMachine.transition(tx, {
        escrowId,
        from: escrow.status,
        to: EscrowStatus.DISPUTED,
        payload: {
          adoptionId: escrow.adoption?.id ?? null,
          reason: reason ?? null,
        },
      });
    });
  }

  async resolveDispute(escrowId: string, resolution: 'RELEASED' | 'REFUNDED') {
    return this.prisma.$transaction(async (tx) => {
      const escrow = await tx.escrow.findUnique({
        where: { id: escrowId },
        include: { adoption: true },
      });

      if (!escrow) {
        throw new NotFoundException('Escrow not found');
      }
      if (escrow.status !== EscrowStatus.DISPUTED) {
        // Only a disputed escrow can be resolved; a FUNDED one would
        // otherwise pass as an ordinary release or refund.
        throw new EscrowInvalidTransitionException(
          escrow.status,
          EscrowStatus[resolution],
          `Only a DISPUTED escrow can be resolved; this one is ${escrow.status}`,
        );
      }

      // DISPUTED → RELEASED | REFUNDED records ESCROW_RELEASED or
      // ESCROW_REFUNDED, which is what event replay reads.
      const updated = await this.stateMachine.transition(tx, {
        escrowId,
        from: escrow.status,
        to: EscrowStatus[resolution],
        payload: {
          adoptionId: escrow.adoption?.id ?? null,
          resolution,
          resolvedDispute: true,
        },
      });

      // The dispute's own outcome, which dispute analytics count.
      await tx.eventLog.create({
        data: {
          entityType: EventEntityType.ESCROW,
          entityId: escrowId,
          eventType: EventType.DISPUTE_RESOLVED,
          payload: {
            escrowId,
            adoptionId: escrow.adoption?.id ?? null,
            resolution,
          },
        },
      });

      return updated;
    });
  }

  /**
   * Settles an escrow that may never have been funded, such as an optional
   * custody deposit nobody paid. An unfunded escrow holds nothing, so there
   * is nothing to release or refund: it is left as it is and null is
   * returned. Any other status goes through the state machine as usual.
   */
  async settleIfFunded(
    escrowId: string,
    outcome: 'RELEASED' | 'REFUNDED',
    txHash?: string,
  ) {
    const escrow = await this.prisma.escrow.findUnique({
      where: { id: escrowId },
      select: { status: true },
    });
    if (!escrow) {
      throw new NotFoundException('Escrow not found');
    }
    if (escrow.status === EscrowStatus.CREATED) {
      return null;
    }
    return outcome === 'RELEASED'
      ? this.releaseEscrow(escrowId, txHash)
      : this.refundEscrow(escrowId, txHash);
  }

  async refundEscrow(
    escrowId: string,
    txHash?: string,
    options?: { viaDisputeResolution?: boolean },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const escrow = await tx.escrow.findUnique({
        where: { id: escrowId },
      });
      if (!escrow) {
        throw new NotFoundException('Escrow not found');
      }

      const updatedEscrow = await this.stateMachine.transition(tx, {
        escrowId,
        from: escrow.status,
        to: EscrowStatus.REFUNDED,
        data: { refundTxHash: txHash },
        txHash,
        payload: { amount: Number(escrow.amount) },
      });

      await this.ledger.recordRefund(
        {
          amount: Number(escrow.amount),
          currency: escrow.assetCode,
          escrowId,
          feeScheduleId: escrow.feeScheduleId ?? undefined,
          occurredAt: new Date(),
          metadata: { refundTxHash: txHash },
        },
        tx,
      );

      return updatedEscrow;
    });
  }
}
