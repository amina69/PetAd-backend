import { EventType } from '@prisma/client';
import { disputeReducer } from './dispute.reducer';

describe('disputeReducer', () => {
  it('reconstructs dispute status through lifecycle events', () => {
    let state = {};
    state = disputeReducer(state, {
      eventType: EventType.DISPUTE_OPENED,
      payload: { disputeId: 'disp-1', reason: 'Non-delivery' },
    });
    expect(state).toEqual({
      status: 'OPEN',
      disputeId: 'disp-1',
      reason: 'Non-delivery',
    });

    state = disputeReducer(state, {
      eventType: EventType.DISPUTE_ASSIGNED,
      payload: { assignedTo: 'admin-1' },
    });
    expect(state).toMatchObject({ status: 'ASSIGNED', assignedTo: 'admin-1' });

    state = disputeReducer(state, {
      eventType: EventType.DISPUTE_COMMENT_ADDED,
      payload: { isPublic: true, comment: 'Please provide info' },
    });
    expect(state).toMatchObject({ commentsCount: 1 });

    state = disputeReducer(state, {
      eventType: EventType.DISPUTE_RESOLVED,
      payload: { resolution: 'Refund issued' },
    });
    expect(state).toMatchObject({ status: 'RESOLVED', resolution: 'Refund issued' });
  });
});
