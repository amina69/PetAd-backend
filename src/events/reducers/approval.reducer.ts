import { EventType, Prisma } from '@prisma/client';

export type ApprovalStatus = 'PENDING' | 'GRANTED' | 'REJECTED' | 'EXPIRED';

export interface ReplayedApprovalState {
  status?: string;
  approvedBy?: string;
}

export interface ApprovalReplayEvent {
  eventType: EventType;
  payload: Prisma.JsonValue;
}

const DEFAULT_APPROVAL_STATUS: ApprovalStatus = 'PENDING';

/**
 * Replays an array of approval events to compute the final approval status.
 *
 * APPROVAL_REASSIGNED does not change status — it only updates the assignee
 * recorded in the event payload.
 */
export function approvalReducer(
  events: { eventType: string; payload?: Record<string, unknown> }[],
): ApprovalStatus;

export function approvalReducer(
  state: ReplayedApprovalState,
  event: ApprovalReplayEvent,
): ReplayedApprovalState;

export function approvalReducer(
  arg1:
    | { eventType: string; payload?: Record<string, unknown> }[]
    | ReplayedApprovalState,
  arg2?: ApprovalReplayEvent,
): ApprovalStatus | ReplayedApprovalState {
  if (Array.isArray(arg1)) {
    let status: ApprovalStatus = DEFAULT_APPROVAL_STATUS;

    for (const event of arg1) {
      switch (event.eventType) {
        case 'APPROVAL_REQUESTED':
          status = 'PENDING';
          break;
        case 'APPROVAL_GRANTED':
          status = 'GRANTED';
          break;
        case 'APPROVAL_REJECTED':
          status = 'REJECTED';
          break;
        case 'APPROVAL_EXPIRED':
          status = 'EXPIRED';
          break;
        case 'APPROVAL_REASSIGNED':
          // Reassignment keeps the current status; payload carries newAssigneeId
          break;
        default:
          break;
      }
    }

    return status;
  }

  // Legacy (state, event) shape used by the event-replay fixture.
  return arg1;
}