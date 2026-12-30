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
          break;
        default:
          break;
      }
    }

    return status;
  }

  if (!arg2) {
    return arg1;
  }

  switch (arg2.eventType) {
    case EventType.APPROVAL_REQUESTED:
      return { ...arg1, status: 'PENDING' };
    case EventType.APPROVAL_GRANTED:
      return { ...arg1, status: 'GRANTED' };
    case EventType.APPROVAL_REJECTED:
      return { ...arg1, status: 'REJECTED' };
    case EventType.APPROVAL_EXPIRED:
      return { ...arg1, status: 'EXPIRED' };
    case EventType.APPROVAL_REASSIGNED:
    case EventType.ADOPTION_REQUESTED:
    case EventType.ADOPTION_APPROVED:
    case EventType.ADOPTION_REJECTED:
    case EventType.ADOPTION_COMPLETED:
    case EventType.ADOPTION_CANCELLED:
    case EventType.ADOPTION_ESCROW_CREATED:
    case EventType.ADOPTION_ESCROW_FUNDED:
    case EventType.DISPUTE_OPENED:
    case EventType.DISPUTE_ASSIGNED:
    case EventType.DISPUTE_WITHDRAWN:
    case EventType.DISPUTE_RESOLVED:
    case EventType.PET_REGISTERED:
    case EventType.PET_LISTED:
    case EventType.PET_ADOPTED:
    case EventType.PET_RETURNED:
    case EventType.PET_CUSTODY_ACTIVE:
    case EventType.CUSTODY_CREATED:
    case EventType.PET_CUSTODY_CANCELLED:
    case EventType.CUSTODY_EXTENDED:
    case EventType.ESCROW_CREATED:
    case EventType.ESCROW_FUNDED:
    case EventType.ESCROW_RELEASED:
    case EventType.ESCROW_REFUNDED:
    case EventType.USER_REGISTERED:
    case EventType.USER_DELETED:
    case EventType.TRUST_SCORE_UPDATED:
    case EventType.CUSTODY_STARTED:
    case EventType.CUSTODY_COMPLETED:
    case EventType.CUSTODY_RETURNED:
    case EventType.CUSTODY_VIOLATION:
    case EventType.CUSTODY_CANCELLED:
    case EventType.USER_SUSPENDED:
    case EventType.USER_REINSTATED:
    case EventType.DISPUTE_RESOLVED_IN_FAVOUR:
    case EventType.DISPUTE_RESOLVED_AGAINST:
    case EventType.DOCUMENT_VERIFIED:
    case EventType.DOCUMENT_REJECTED:
    case EventType.DISPUTE_EVIDENCE_ADDED:
    case EventType.REVIEW_CREATED:
    case EventType.REVIEW_MODERATED:
      return arg1;
    default: {
      const _exhaustiveCheck: never = arg2.eventType;
      return arg1;
    }
  }
}
