import { EscrowStatus, EventType } from '@prisma/client';
import {
  ESCROW_TRANSITIONS,
  EscrowInvalidTransitionException,
  EscrowStateMachine,
} from './escrow-state-machine';

const S = EscrowStatus;
const ALL: EscrowStatus[] = [
  S.CREATED,
  S.FUNDED,
  S.RELEASED,
  S.REFUNDED,
  S.DISPUTED,
];

/** The edges the specification allows (issue #269), written out by hand. */
const ALLOWED = new Set<string>([
  `${S.CREATED}->${S.FUNDED}`,
  `${S.FUNDED}->${S.RELEASED}`,
  `${S.FUNDED}->${S.REFUNDED}`,
  `${S.FUNDED}->${S.DISPUTED}`,
  `${S.DISPUTED}->${S.RELEASED}`,
  `${S.DISPUTED}->${S.REFUNDED}`,
]);

const EXPECTED_EVENT: Record<string, EventType> = {
  [`${S.CREATED}->${S.FUNDED}`]: EventType.ESCROW_FUNDED,
  [`${S.FUNDED}->${S.RELEASED}`]: EventType.ESCROW_RELEASED,
  [`${S.FUNDED}->${S.REFUNDED}`]: EventType.ESCROW_REFUNDED,
  [`${S.FUNDED}->${S.DISPUTED}`]: EventType.DISPUTE_OPENED,
  [`${S.DISPUTED}->${S.RELEASED}`]: EventType.ESCROW_RELEASED,
  [`${S.DISPUTED}->${S.REFUNDED}`]: EventType.ESCROW_REFUNDED,
};

const pairs: [EscrowStatus, EscrowStatus][] = ALL.flatMap((from) =>
  ALL.map((to): [EscrowStatus, EscrowStatus] => [from, to]),
);

function mockTx(updateCount = 1, statusAfter?: EscrowStatus) {
  return {
    escrow: {
      updateMany: jest.fn().mockResolvedValue({ count: updateCount }),
      findUnique: jest
        .fn()
        .mockResolvedValue(statusAfter ? { status: statusAfter } : null),
      findUniqueOrThrow: jest
        .fn()
        .mockImplementation(({ where }: { where: { id: string } }) =>
          Promise.resolve({ id: where.id, status: statusAfter }),
        ),
    },
    eventLog: { create: jest.fn().mockResolvedValue({}) },
  };
}

describe('EscrowStateMachine', () => {
  const machine = new EscrowStateMachine();

  it('covers every pair of the five statuses', () => {
    expect(pairs).toHaveLength(25);
    expect(Object.keys(ESCROW_TRANSITIONS).sort()).toEqual([...ALL].sort());
  });

  describe.each(pairs)('%s -> %s', (from, to) => {
    const allowed = ALLOWED.has(`${from}->${to}`);

    it(allowed ? 'is allowed' : 'is refused', () => {
      expect(machine.canTransition(from, to)).toBe(allowed);
      if (allowed) {
        expect(() => machine.assertValidTransition(from, to)).not.toThrow();
        expect(machine.eventFor(from, to)).toBe(
          EXPECTED_EVENT[`${from}->${to}`],
        );
      } else {
        let thrown: unknown;
        try {
          machine.assertValidTransition(from, to);
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(EscrowInvalidTransitionException);
        expect(thrown).toMatchObject({
          code: 'ESCROW_INVALID_TRANSITION',
          fromStatus: from,
          toStatus: to,
        });
        expect((thrown as EscrowInvalidTransitionException).getStatus()).toBe(
          422,
        );
      }
    });

    it(
      allowed
        ? 'applies with a compare-and-set and records its event'
        : 'writes nothing',
      async () => {
        const tx = mockTx(1, to);
        const run = machine.transition(tx as never, {
          escrowId: 'escrow-1',
          from,
          to,
          txHash: 'tx-1',
        });

        if (!allowed) {
          await expect(run).rejects.toBeInstanceOf(
            EscrowInvalidTransitionException,
          );
          expect(tx.escrow.updateMany).not.toHaveBeenCalled();
          expect(tx.eventLog.create).not.toHaveBeenCalled();
          return;
        }

        await expect(run).resolves.toMatchObject({ status: to });
        expect(tx.escrow.updateMany).toHaveBeenCalledWith({
          where: { id: 'escrow-1', status: from },
          data: { status: to },
        });
        expect(tx.eventLog.create).toHaveBeenCalledTimes(1);
        const [event] = tx.eventLog.create.mock.calls[0] as [unknown];
        expect(event).toMatchObject({
          data: {
            entityId: 'escrow-1',
            eventType: EXPECTED_EVENT[`${from}->${to}`],
            txHash: 'tx-1',
            payload: { fromStatus: from, toStatus: to },
          },
        });
      },
    );
  });

  describe('terminal statuses', () => {
    it.each([S.RELEASED, S.REFUNDED])(
      '%s has no way out, including to itself',
      (terminal) => {
        expect(machine.isTerminal(terminal)).toBe(true);
        expect(machine.allowedTransitions(terminal)).toEqual([]);
        for (const to of ALL) {
          expect(() => machine.assertValidTransition(terminal, to)).toThrow(
            /terminal status/,
          );
        }
      },
    );

    it.each([S.CREATED, S.FUNDED, S.DISPUTED])('%s is not terminal', (s) => {
      expect(machine.isTerminal(s)).toBe(false);
    });

    it('cannot be mutated at runtime', () => {
      expect(Object.isFrozen(ESCROW_TRANSITIONS)).toBe(true);
      expect(Object.isFrozen(ESCROW_TRANSITIONS[S.FUNDED])).toBe(true);
    });
  });

  describe('concurrency', () => {
    it('refuses, and records nothing, when the status changed underneath', async () => {
      // A release read FUNDED, but a refund committed first.
      const tx = mockTx(0, S.REFUNDED);

      await expect(
        machine.transition(tx as never, {
          escrowId: 'escrow-1',
          from: S.FUNDED,
          to: S.RELEASED,
        }),
      ).rejects.toMatchObject({
        code: 'ESCROW_INVALID_TRANSITION',
        fromStatus: S.REFUNDED,
        toStatus: S.RELEASED,
      });
      expect(tx.eventLog.create).not.toHaveBeenCalled();
    });

    it('reports an escrow that no longer exists', async () => {
      const tx = mockTx(0);

      await expect(
        machine.transition(tx as never, {
          escrowId: 'gone',
          from: S.CREATED,
          to: S.FUNDED,
        }),
      ).rejects.toThrow(/no longer exists/);
    });
  });
});
