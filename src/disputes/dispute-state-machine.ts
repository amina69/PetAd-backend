import { Injectable } from '@nestjs/common';
import { DisputeOutcome, DisputeStatus } from '@prisma/client';
import { AppException } from '../common/exceptions/app.exception';
import { ErrorCode } from '../common/exceptions/error-codes';

/**
 * Actors that can drive a dispute transition.
 *
 * `RESPONDENT` is included in the table so the rules are explicit: a
 * respondent can never move a dispute to another state.
 */
export type DisputeActor = 'FILER' | 'RESPONDENT' | 'ADMIN' | 'SYSTEM';

export interface DisputeTransitionRule {
  from: DisputeStatus;
  to: DisputeStatus;
  actors: readonly DisputeActor[];
}

export interface DisputeTransitionContext {
  assigneeId?: string | null;
  outcome?: DisputeOutcome | string | null;
  note?: string | null;
  resolutionNote?: string | null;
}

/** Allowed target states for each state. */
export const DISPUTE_TRANSITIONS: Readonly<
  Record<DisputeStatus, readonly DisputeStatus[]>
> = {
  [DisputeStatus.OPEN]: [DisputeStatus.UNDER_REVIEW, DisputeStatus.WITHDRAWN],
  [DisputeStatus.UNDER_REVIEW]: [DisputeStatus.RESOLVED],
  [DisputeStatus.RESOLVED]: [],
  [DisputeStatus.WITHDRAWN]: [],
};

/**
 * Single source of truth for transitions and the actors allowed to make them.
 *
 * OPEN -> UNDER_REVIEW requires an admin assignment.
 * OPEN -> WITHDRAWN is reserved for the filer and is only possible before
 * review starts.
 * UNDER_REVIEW -> RESOLVED requires an admin, an outcome and a written note.
 */
export const DISPUTE_TRANSITION_TABLE: readonly DisputeTransitionRule[] = [
  {
    from: DisputeStatus.OPEN,
    to: DisputeStatus.UNDER_REVIEW,
    actors: ['ADMIN'],
  },
  {
    from: DisputeStatus.OPEN,
    to: DisputeStatus.WITHDRAWN,
    actors: ['FILER'],
  },
  {
    from: DisputeStatus.UNDER_REVIEW,
    to: DisputeStatus.RESOLVED,
    actors: ['ADMIN'],
  },
];

export const ADMIN_REQUIRED_TRANSITIONS: readonly DisputeStatus[] = [
  DisputeStatus.UNDER_REVIEW,
  DisputeStatus.RESOLVED,
];

@Injectable()
export class DisputeStateMachine {
  isValidTransition(from: DisputeStatus, to: DisputeStatus): boolean {
    return this.findRule(from, to) !== undefined;
  }

  canActorPerform(
    from: DisputeStatus,
    to: DisputeStatus,
    actor: DisputeActor,
  ): boolean {
    const rule = this.findRule(from, to);
    return rule ? rule.actors.includes(actor) : false;
  }

  getAllowedTransitions(
    from: DisputeStatus,
    actor?: DisputeActor,
  ): DisputeStatus[] {
    const targets = DISPUTE_TRANSITIONS[from] ?? [];
    return targets.filter((to) => {
      if (!actor) return true;
      return this.canActorPerform(from, to, actor);
    });
  }

  requiresAdmin(to: DisputeStatus): boolean {
    return ADMIN_REQUIRED_TRANSITIONS.includes(to);
  }

  /**
   * Validates a transition and its requirements. When `actor` is omitted only
   * the transition table is checked; when it is supplied, actor permissions
   * and required context (assignment, outcome and note) are also enforced.
   */
  assertValidTransition(
    from: DisputeStatus,
    to: DisputeStatus,
    actor?: DisputeActor,
    context: DisputeTransitionContext = {},
  ): void {
    const rule = this.findRule(from, to);
    if (!rule) {
      throw this.invalid(from, to, actor, 'transition not allowed');
    }

    if (actor && !rule.actors.includes(actor)) {
      throw this.invalid(
        from,
        to,
        actor,
        `actor ${actor} is not allowed`,
      );
    }

    if (actor !== undefined) {
      const assignee = context.assigneeId?.trim();
      if (to === DisputeStatus.UNDER_REVIEW && !assignee) {
        throw this.invalid(
          from,
          to,
          actor,
          'an admin assignee is required',
        );
      }

      if (to === DisputeStatus.RESOLVED) {
        const note = (context.note ?? context.resolutionNote ?? '').trim();
        if (!context.outcome || !note) {
          throw this.invalid(
            from,
            to,
            actor,
            'an outcome and note are required',
          );
        }
      }
    }
  }

  private findRule(
    from: DisputeStatus,
    to: DisputeStatus,
  ): DisputeTransitionRule | undefined {
    return DISPUTE_TRANSITION_TABLE.find(
      (rule) => rule.from === from && rule.to === to,
    );
  }

  private invalid(
    from: DisputeStatus,
    to: DisputeStatus,
    actor: DisputeActor | undefined,
    reason: string,
  ): AppException {
    return new AppException(
      ErrorCode.DISPUTE_INVALID_TRANSITION,
      `Invalid dispute transition from ${from} to ${to}: ${reason}`,
      422,
      { from, to, actor: actor ?? null, reason },
    );
  }
}
