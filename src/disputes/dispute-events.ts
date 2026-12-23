import { Injectable } from '@nestjs/common';
@Injectable()
export class DisputeEventReducer {
  reduce(state: any, event: { type: DisputeEventType; payload: any }) {
    switch (event.type) {
      case DisputeEventType.DISPUTE_OPENED:
        return { ...state, ...event.payload, status: 'OPEN' };
      case DisputeEventType.DISPUTE_COMMENT_ADDED:
        return {
          ...state,
          comments: [...(state.comments || []), event.payload],
        };
      case DisputeEventType.DISPUTE_EVIDENCE_ADDED:
        return {
          ...state,
          evidence: [...(state.evidence || []), event.payload],
        };
      case DisputeEventType.DISPUTE_ASSIGNED:
        return { ...state, assigneeId: event.payload.assigneeId };
      case DisputeEventType.DISPUTE_RESOLVED:
        return { ...state, status: 'RESOLVED', resolution: event.payload.resolution };
      case DisputeEventType.DISPUTE_WITHDRAWN:
        return { ...state, status: 'WITHDRAWN' };
      default:
        return state;
    }
  }

  reconstruct(events: Array<{ type: DisputeEventType; payload: any }>) {
    return events.reduce((acc, event) => this.reduce(acc, event), {});
  }
}

@Injectable()
export class DisputeEventsService {
  public replayDisputeEvents(events: any[]): any {
    let status = 'OPEN';
    for (const event of events) {
      if (event.type === 'DISPUTE_RESOLVED') {
        status = 'RESOLVED';
      } else if (event.type === 'DISPUTE_WITHDRAWN') {
        status = 'WITHDRAWN';
      }
    }
    return { status };
  }

  public notifyCounterparty(comment: any): void {
    // Notifies counterparty of public comment
  }
}

export enum DisputeEventType {
  DISPUTE_OPENED = 'DISPUTE_OPENED',
  DISPUTE_COMMENT_ADDED = 'DISPUTE_COMMENT_ADDED',
  DISPUTE_EVIDENCE_ADDED = 'DISPUTE_EVIDENCE_ADDED',
  DISPUTE_ASSIGNED = 'DISPUTE_ASSIGNED',
  DISPUTE_RESOLVED = 'DISPUTE_RESOLVED',
  DISPUTE_WITHDRAWN = 'DISPUTE_WITHDRAWN',
}

export interface DisputeEvent {
  id: string;
  type: DisputeEventType;
  disputeId: string;
  actorId: string;
  payload: any;
  createdAt: Date;
}

export class DisputeReducer {
  static reduce(events: DisputeEvent[]) {
    return events.reduce((state, event) => {
      switch (event.type) {
        case DisputeEventType.DISPUTE_OPENED:
          return { ...state, id: event.disputeId, status: 'OPEN', ...event.payload };
        case DisputeEventType.DISPUTE_ASSIGNED:
          return { ...state, assigneeId: event.payload.assigneeId };
        case DisputeEventType.DISPUTE_RESOLVED:
          return { ...state, status: 'RESOLVED', resolution: event.payload.resolution };
        case DisputeEventType.DISPUTE_WITHDRAWN:
          return { ...state, status: 'WITHDRAWN' };
        default:
          return state;
      }
    }, {});
  }
}
