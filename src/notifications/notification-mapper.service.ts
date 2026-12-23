import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EventBusService, PublishEventDto } from '../events/event-bus.service';

export type AudienceRole = 'adopter' | 'owner' | 'admins' | 'counterparty';

export interface NotificationRule {
  eventType: string;
  audience: AudienceRole[];
  template: string;
  channels: string[];
  priority: 'high' | 'normal' | 'low';
}

@Injectable()
export class NotificationMapperService {
  private readonly logger = new Logger(NotificationMapperService.name);

  private readonly rules: NotificationRule[] = [
    {
      eventType: 'ADOPTION_REQUESTED',
      audience: ['owner', 'admins'],
      template: 'adoption-requested',
      channels: ['email', 'toast'],
      priority: 'high',
    },
    {
      eventType: 'ADOPTION_APPROVED',
      audience: ['adopter'],
      template: 'adoption-approved',
      channels: ['email', 'toast'],
      priority: 'high',
    },
    {
      eventType: 'ADOPTION_REJECTED',
      audience: ['adopter'],
      template: 'adoption-rejected',
      channels: ['email', 'toast'],
      priority: 'normal',
    },
    {
      eventType: 'ADOPTION_COMPLETED',
      audience: ['adopter', 'owner'],
      template: 'adoption-completed',
      channels: ['email', 'toast'],
      priority: 'high',
    },
    {
      eventType: 'ESCROW_FUNDED',
      audience: ['owner', 'adopter'],
      template: 'escrow-funded',
      channels: ['email', 'toast'],
      priority: 'normal',
    },
    {
      eventType: 'CUSTODY_STARTED',
      audience: ['adopter', 'owner'],
      template: 'custody-started',
      channels: ['email', 'toast'],
      priority: 'normal',
    },
  ];

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventBus: EventBusService,
  ) {
    this.eventBus.registerConsumer('notification-mapper', async (event) => {
      await this.handleEvent(event);
    });
  }

  async handleEvent(event: PublishEventDto): Promise<void>
  {
    const matchingRules = this.rules.filter((r) => r.eventType === event.eventType);
    if (matchingRules.length === 0) {
      return;
    }

    for (const rule of matchingRules) {
      const recipientUserIds = await this.resolveRecipients(rule.audience, event);
      for (const userId of recipientUserIds) {
        for (const channel of rule.channels) {
          const dedupeKey = `${event.eventId}:${userId}:${channel}`;
          const alreadyProcessed = await this.checkDedupe(dedupeKey);
          if (alreadyProcessed) {
            continue;
          }
          await this.dispatchNotification({
            eventId: event.eventId,
            userId,
            channel,
            template: rule.template,
            priority: rule.priority,
            payload: event.payload,
          });
          await this.recordDedupe(dedupeKey, event.eventId, userId, channel);
        }
      }
    }
  }

  async resolveRecipients(audience: AudienceRole[], event: PublishEventDto): Promise<string[]> {
    const userIds = new Set<string>();
    const payload = (event.payload ?? {}) as Record<string, any>;

    for (const aud of audience) {
      if (aud === 'adopter') {
        if (payload.adopterId && typeof payload.adopterId === 'string') {
          userIds.add(payload.adopterId);
        } else if (event.aggregateId) {
          const adoption = await this.prisma.adoption.findUnique({
            where: { id: event.aggregateId },
            select: { adopterId: true },
          });
          if (adoption?.adopterId) userIds.add(adoption.adopterId);
        }
      } else if (aud === 'owner') {
        if (payload.ownerId && typeof payload.ownerId === 'string') {
          userIds.add(payload.ownerId);
        } else if (event.aggregateId) {
          const adoption = await this.prisma.adoption.findUnique({
            where: { id: event.aggregateId },
            select: { ownerId: true },
          });
          if (adoption?.ownerId) userIds.add(adoption.ownerId);
        }
      } else if (aud === 'admins') {
        const admins = await this.prisma.user.findMany({
          where: { role: 'ADMIN' },
          select: { id: true },
        });
        for (const admin of admins) {
          userIds.add(admin.id);
        }
      } else if (aud === 'counterparty') {
        if (payload.counterpartyId && typeof payload.counterpartyId === 'string') {
          userIds.add(payload.counterpartyId);
        }
      }
    }

    return Array.from(userIds);
  }

  private async checkDedupe(dedupeKey: string): Promise<boolean> {
    try {
      const record = await (this.prisma as any).processedNotification?.findUnique?.({
        where: { dedupeKey },
      });
      return !!record;
    } catch {
      return false;
    }
  }

  private async recordDedupe(
    dedupeKey: string,
    eventId: string,
    userId: string,
    channel: string,
  ): Promise<void> {
    try {
      await (this.prisma as any).processedNotification?.upsert?.({
        where: { dedupeKey },
        update: {},
        create: {
          dedupeKey,
          eventId,
          userId,
          channel,
        },
      });
    } catch (error) {
      this.logger.debug(`Failed to record notification dedupe: ${error}`);
    }
  }

  private async dispatchNotification(params: {
    eventId: string;
    userId: string;
    channel: string;
    template: string;
    priority: 'high' | 'normal' | 'low';
    payload: any;
  }): Promise<void> {
    this.logger.log(
      `Dispatching notification [template: ${params.template}, channel: ${params.channel}, priority: ${params.priority}] to user ${params.userId} for event ${params.eventId}`,
    );
  }
}
