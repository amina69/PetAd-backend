import { EventType } from '@prisma/client';
import { getDisputeNotificationRule } from './dispute-notification.mapper';

describe('DisputeNotificationMapper', () => {
  it('notifies counterparty of public comments and skips private comments', () => {
    const publicRule = getDisputeNotificationRule(EventType.DISPUTE_COMMENT_ADDED, { isPublic: true });
    expect(publicRule.notifyCounterparty).toBe(true);

    const privateRule = getDisputeNotificationRule(EventType.DISPUTE_COMMENT_ADDED, { isPublic: false });
    expect(privateRule.notifyCounterparty).toBe(false);
  });

  it('notifies counterparty on dispute opened', () => {
    const rule = getDisputeNotificationRule(EventType.DISPUTE_OPENED, {});
    expect(rule.notifyCounterparty).toBe(true);
  });
});
