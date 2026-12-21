import { EventType, Prisma } from '@prisma/client';

export interface ReplayedDisputeState {
  status?: string;
  disputeId?: string;
  reason?: string;
  resolution?: string;
  assignedTo?: string;
  commentsCount?: number;
  evidenceCount?: number;
}

export interface DisputeReplayEvent {
  eventType: EventType;
  payload: Prisma.JsonValue;
}

export function disputeReducer(
  state: ReplayedDisputeState,
  event: DisputeReplayEvent,
): ReplayedDisputeState {
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  switch (event.eventType) {
    case EventType.DISPUTE_OPENED:
      return {
        ...state,
        status: 'OPEN',
        disputeId: (payload.disputeId as string) ?? state.disputeId,
        reason: (payload.reason as string) ?? state.reason,
      };
    case EventType.DISPUTE_ASSIGNED:
      return {
        ...state,
        status: 'ASSIGNED',
        assignedTo: (payload.assignedTo as string) ?? state.assignedTo,
      };
    case EventType.DISPUTE_COMMENT_ADDED:
      return {
        ...state,
        commentsCount: (state.commentsCount ?? 0) + 1,
      };
    case EventType.DISPUTE_EVIDENCE_ADDED:
      return {
        ...state,
        evidenceCount: (state.evidenceCount ?? 0) + 1,
      };
    case EventType.DISPUTE_RESOLVED:
      return {
        ...state,
        status: 'RESOLVED',
        resolution: (payload.resolution as string) ?? state.resolution,
      };
    case EventType.DISPUTE_WITHDRAWN:
      return {
        ...state,
        status: 'WITHDRAWN',
      };
    case EventType.ADOPTION_REQUESTED:
    case EventType.ADOPTION_APPROVED:
    case EventType.ADOPTION_REJECTED:
    case EventType.ADOPTION_COMPLETED:
    case EventType.ADOPTION_CANCELLED:
    case EventType.ADOPTION_ESCROW_CREATED:
    case EventType.ADOPTION_ESCROW_FUNDED:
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
    case EventType.REVIEW_CREATED:
      return state;
    default: {
      const _exhaustiveCheck: never = event.eventType;
      return state;
    }
  }
}
