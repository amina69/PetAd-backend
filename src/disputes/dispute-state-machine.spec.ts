import { DisputeOutcome, DisputeStatus } from '@prisma/client';
import { AppException } from '../common/exceptions/app.exception';
import {
  DISPUTE_TRANSITION_TABLE,
  DISPUTE_TRANSITIONS,
  DisputeStateMachine,
} from './dispute-state-machine';
import type { DisputeActor } from './dispute-state-machine';

const ALL_STATUSES = Object.values(DisputeStatus);
const ALL_ACTORS: DisputeActor[] = [
  'FILER',
  'RESPONDENT',
  'ADMIN',
  'SYSTEM',
];

describe('DisputeStateMachine', () => {
  const machine = new DisputeStateMachine();

  describe('transition table', () => {
    const cases = ALL_STATUSES.flatMap((from) =>
      ALL_STATUSES.map((to) => {
        const allowed = DISPUTE_TRANSITIONS[from].includes(to);
        return { from, to, allowed };
      }),
    );

    it.each(cases)(
      '$from -> $to is allowed=$allowed',
      ({ from, to, allowed }) => {
        expect(machine.isValidTransition(from, to)).toBe(allowed);
        if (allowed) {
          expect(() => machine.assertValidTransition(from, to)).not.toThrow();
        } else {
          expect(() => machine.assertValidTransition(from, to)).toThrow(
            AppException,
          );
        }
      },
    );
  });

  describe('actor permissions', () => {
    const rules = DISPUTE_TRANSITION_TABLE.flatMap((rule) =>
      ALL_ACTORS.map((actor) => ({
        from: rule.from,
        to: rule.to,
        actor,
        allowed: rule.actors.includes(actor),
      })),
    );

    it.each(rules)(
      '$from -> $to by $actor is allowed=$allowed',
      ({ from, to, actor, allowed }) => {
        expect(machine.canActorPerform(from, to, actor)).toBe(allowed);
        const context = {
          assigneeId: 'admin-1',
          outcome: DisputeOutcome.RELEASE_TO_OWNER,
          note: 'Resolved after reviewing the evidence.',
        };
        if (allowed) {
          expect(() =>
            machine.assertValidTransition(from, to, actor, context),
          ).not.toThrow();
        } else {
          expect(() =>
            machine.assertValidTransition(from, to, actor, context),
          ).toThrow(AppException);
        }
      },
    );

    it('never lets the respondent change state', () => {
      for (const rule of DISPUTE_TRANSITION_TABLE) {
        expect(
          machine.canActorPerform(rule.from, rule.to, 'RESPONDENT'),
        ).toBe(false);
      }
    });
  });

  describe('withdrawal and review requirements', () => {
    it('allows the filer to withdraw while OPEN', () => {
      expect(() =>
        machine.assertValidTransition(
          DisputeStatus.OPEN,
          DisputeStatus.WITHDRAWN,
          'FILER',
        ),
      ).not.toThrow();
    });

    it('refuses withdrawal once review has started', () => {
      expect(() =>
        machine.assertValidTransition(
          DisputeStatus.UNDER_REVIEW,
          DisputeStatus.WITHDRAWN,
          'FILER',
        ),
      ).toThrow(AppException);
    });

    it('requires an assignee to enter UNDER_REVIEW', () => {
      expect(() =>
        machine.assertValidTransition(
          DisputeStatus.OPEN,
          DisputeStatus.UNDER_REVIEW,
          'ADMIN',
          {},
        ),
      ).toThrow(AppException);
    });

    it('requires an outcome and note to resolve', () => {
      expect(() =>
        machine.assertValidTransition(
          DisputeStatus.UNDER_REVIEW,
          DisputeStatus.RESOLVED,
          'ADMIN',
          { outcome: DisputeOutcome.REFUND_TO_HOLDER, note: '  ' },
        ),
      ).toThrow(AppException);
    });

    it('uses DISPUTE_INVALID_TRANSITION as the error code', () => {
      let thrown: unknown;
      try {
        machine.assertValidTransition(
          DisputeStatus.RESOLVED,
          DisputeStatus.OPEN,
          'ADMIN',
        );
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(AppException);
      expect((thrown as AppException).code).toBe('DISPUTE_INVALID_TRANSITION');
    });
  });
});
