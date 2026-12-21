import { EventType, Prisma } from '@prisma/client';

export interface DisputeNotificationRule {
  notifyCounterparty: boolean;
  notifyAssignee: boolean;
  notifyCreator: boolean;
  requiresPublicCheck?: boolean;
}

export function getDisputeNotificationRule(eventType: EventType, payload: Prisma.JsonValue): DisputeNotificationRule {
  const p = (payload ?? {}) as Record<string, unknown>;
  switch (eventType) {
    case EventType.DISPUTE_OPENED:
      return { notifyCounterparty: true, notifyAssignee: false, notifyCreator: false };
    case EventType.DISPUTE_COMMENT_ADDED:
      return {
        notifyCounterparty: p.isPublic === true,
        notifyAssignee: true,
        notifyCreator: true,
        requiresPublicCheck: true,
      };
    case EventType.DISPUTE_EVIDENCE_ADDED:
      return { notifyCounterparty: true, notifyAssignee: true, notifyCreator: false };
    case EventType.DISPUTE_ASSIGNED:
      return { notifyCounterparty: false, notifyAssignee: true, notifyCreator: true };
    case EventType.DISPUTE_RESOLVED:
    case EventType.DISPUTE_WITHDRAWN:
      return { notifyCounterparty: true, notifyAssignee: true, notifyCreator: true };
    default:
      return { notifyCounterparty: false, notifyAssignee: false, notifyCreator: false };
  }
}
