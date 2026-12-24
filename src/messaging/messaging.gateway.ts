import { Injectable } from '@nestjs/common';
import { Observable, Subject, filter } from 'rxjs';

export interface MessagingRoomEvent {
  event: 'message.new' | 'message.read';
  conversationId: string;
  room: string;
  userIds: string[];
  payload: unknown;
  emittedAt: string;
}

/**
 * In-process realtime delivery hub.
 *
 * Events are addressed to participant rooms (`user:<id>`) and the shared
 * conversation room (`conversation:<id>`). Clients can subscribe to their own
 * user stream through `subscribeForUser`. Using rooms keeps delivery from
 * leaking to users who are not participants and avoids duplicate sends.
 */
@Injectable()
export class MessagingGateway {
  private readonly events$ = new Subject<MessagingRoomEvent>();

  emitMessageNew(
    conversationId: string,
    participantIds: string[],
    message: unknown,
  ): void {
    this.publish('message.new', conversationId, participantIds, { message });
  }

  emitMessageRead(
    conversationId: string,
    participantIds: string[],
    receipt: unknown,
  ): void {
    this.publish('message.read', conversationId, participantIds, { receipt });
  }

  emitToConversation(
    conversationId: string,
    event: MessagingRoomEvent['event'],
    payload: unknown,
  ): void {
    this.events$.next({
      event,
      conversationId,
      room: `conversation:${conversationId}`,
      userIds: [],
      payload,
      emittedAt: new Date().toISOString(),
    });
  }

  subscribeForUser(userId: string): Observable<MessagingRoomEvent> {
    return this.events$
      .asObservable()
      .pipe(filter((event) => event.userIds.includes(userId)));
  }

  private publish(
    event: MessagingRoomEvent['event'],
    conversationId: string,
    participantIds: string[],
    payload: unknown,
  ): void {
    const userIds = Array.from(new Set(participantIds.filter(Boolean)));
    this.events$.next({
      event,
      conversationId,
      room: `conversation:${conversationId}`,
      userIds,
      payload,
      emittedAt: new Date().toISOString(),
    });
  }
}
