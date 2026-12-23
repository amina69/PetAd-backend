import { HttpStatus, Injectable } from '@nestjs/common';
import {
  Escrow,
  EscrowStatus,
  EventEntityType,
  EventType,
  Prisma,
} from '@prisma/client';
import { AppException } from '../common/exceptions/app.exception';
import { ErrorCode } from '../common/exceptions/error-codes';

/**
 * Every escrow status change the platform allows, and nothing else.
 *
 * - CREATED  → FUNDED                          (the deposit arrived)
 * - FUNDED   → RELEASED | REFUNDED | DISPUTED  (settle, or contest)
 * - DISPUTED → RELEASED | REFUNDED            (a dispute is resolved)
 *
 * RELEASED and REFUNDED are terminal: the money has left the escrow, so
 * nothing may change their status again. There is deliberately no edge out
 * of CREATED other than FUNDED: an escrow that was never funded holds
 * nothing to release or refund.
 */
export const ESCROW_TRANSITIONS: Readonly<
  Record<EscrowStatus, readonly EscrowStatus[]>
> = Object.freeze({
  [EscrowStatus.CREATED]: Object.freeze([EscrowStatus.FUNDED]),
  [EscrowStatus.FUNDED]: Object.freeze([
    EscrowStatus.RELEASED,
    EscrowStatus.REFUNDED,
    EscrowStatus.DISPUTED,
  ]),
  [EscrowStatus.DISPUTED]: Object.freeze([
    EscrowStatus.RELEASED,
    EscrowStatus.REFUNDED,
  ]),
  [EscrowStatus.RELEASED]: Object.freeze([]),
  [EscrowStatus.REFUNDED]: Object.freeze([]),
});

/**
 * The event recorded when an escrow enters each status. It depends on the
 * status entered, not on where it came from: event replay
 * (src/events/reducers/escrow.reducer.ts and the admin replay service)
 * rebuilds an escrow's status from ESCROW_FUNDED, ESCROW_RELEASED and
 * ESCROW_REFUNDED, so a dispute settled by a release must still record
 * ESCROW_RELEASED. The transition's origin is in the payload.
 */
const ENTRY_EVENTS: Readonly<Partial<Record<EscrowStatus, EventType>>> = {
  [EscrowStatus.FUNDED]: EventType.ESCROW_FUNDED,
  [EscrowStatus.RELEASED]: EventType.ESCROW_RELEASED,
  [EscrowStatus.REFUNDED]: EventType.ESCROW_REFUNDED,
  [EscrowStatus.DISPUTED]: EventType.DISPUTE_OPENED,
};

/** Thrown for any status change outside ESCROW_TRANSITIONS. HTTP 422. */
export class EscrowInvalidTransitionException extends AppException {
  constructor(
    public readonly fromStatus: EscrowStatus,
    public readonly toStatus: EscrowStatus,
    reason?: string,
  ) {
    super(
      ErrorCode.ESCROW_INVALID_TRANSITION,
      reason ??
        `Invalid escrow status transition: ${fromStatus} -> ${toStatus}`,
      HttpStatus.UNPROCESSABLE_ENTITY,
      {
        fromStatus,
        toStatus,
        allowedTransitions: ESCROW_TRANSITIONS[fromStatus] ?? [],
      },
    );
  }
}

export interface EscrowTransitionRequest {
  escrowId: string;
  /** The status the caller read; the change only applies if it still holds. */
  from: EscrowStatus;
  to: EscrowStatus;
  /** Extra columns to write with the status, e.g. a transaction hash. */
  data?: Omit<Prisma.EscrowUpdateManyMutationInput, 'status'>;
  actorId?: string;
  txHash?: string;
  /** Recorded in the event's payload next to fromStatus and toStatus. */
  payload?: Record<string, Prisma.InputJsonValue | null>;
}

/**
 * The only place an escrow's status changes.
 *
 * `transition` checks the edge, applies it with a compare-and-set on the
 * status the caller read (so two concurrent settlements cannot both win),
 * and records the matching event in the same database transaction: there is
 * no status change without its event, and no event without its change.
 */
@Injectable()
export class EscrowStateMachine {
  canTransition(from: EscrowStatus, to: EscrowStatus): boolean {
    return ESCROW_TRANSITIONS[from]?.includes(to) ?? false;
  }

  assertValidTransition(from: EscrowStatus, to: EscrowStatus): void {
    if (this.canTransition(from, to)) {
      return;
    }
    if (this.isTerminal(from)) {
      throw new EscrowInvalidTransitionException(
        from,
        to,
        `Escrow is ${from}, a terminal status, and cannot change to ${to}`,
      );
    }
    throw new EscrowInvalidTransitionException(from, to);
  }

  isTerminal(status: EscrowStatus): boolean {
    return (ESCROW_TRANSITIONS[status] ?? []).length === 0;
  }

  allowedTransitions(from: EscrowStatus): readonly EscrowStatus[] {
    return ESCROW_TRANSITIONS[from] ?? [];
  }

  /** The event a valid transition records. */
  eventFor(from: EscrowStatus, to: EscrowStatus): EventType {
    this.assertValidTransition(from, to);
    // Every status with an incoming edge has an entry event.
    return ENTRY_EVENTS[to] as EventType;
  }

  async transition(
    tx: Prisma.TransactionClient,
    request: EscrowTransitionRequest,
  ): Promise<Escrow> {
    const { escrowId, from, to } = request;
    const eventType = this.eventFor(from, to);

    const updated = await tx.escrow.updateMany({
      where: { id: escrowId, status: from },
      data: { ...request.data, status: to },
    });
    if (updated.count === 0) {
      // Someone else moved the escrow since the caller read it (or it is
      // gone). Report what it actually is now, not what the caller assumed.
      const current = await tx.escrow.findUnique({
        where: { id: escrowId },
        select: { status: true },
      });
      throw new EscrowInvalidTransitionException(
        current?.status ?? from,
        to,
        current
          ? `Escrow changed to ${current.status} concurrently; cannot change it to ${to}`
          : `Escrow ${escrowId} no longer exists`,
      );
    }

    await tx.eventLog.create({
      data: {
        entityType: EventEntityType.ESCROW,
        entityId: escrowId,
        eventType,
        actorId: request.actorId ?? null,
        txHash: request.txHash ?? null,
        payload: {
          ...request.payload,
          escrowId,
          fromStatus: from,
          toStatus: to,
        },
      },
    });

    return tx.escrow.findUniqueOrThrow({ where: { id: escrowId } });
  }
}
