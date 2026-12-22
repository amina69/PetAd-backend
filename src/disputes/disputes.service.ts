import { Injectable, NotFoundException, ConflictException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { EventEntityType, EventType, EscrowStatus } from '@prisma/client';
import { CreateDisputeDto } from './dto/create-dispute.dto';
import { NotificationQueueService } from '../jobs/services/notification-queue.service';

@Injectable()
export class DisputesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventsService: EventsService,
    private readonly notificationQueueService: NotificationQueueService,
  ) {}

  async createDispute(filerId: string, dto: CreateDisputeDto) {
    // Check rate limit: 5 disputes per day
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentDisputesCount = await (this.prisma as any).dispute.count({
      where: {
        filerId,
        createdAt: { gte: oneDayAgo },
      },
    });

    if (recentDisputesCount >= 5) {
      throw new BadRequestException('Rate limit exceeded: maximum 5 disputes per day allowed.');
    }

    // Find entity (Adoption or Custody) associated with the escrow
    // Let's check both Adoption and Custody where id == dto.entity or escrowId == dto.entity
    let adoption = await this.prisma.adoption.findUnique({
      where: { id: dto.entity },
      include: { pet: true, adopter: true, owner: true, escrow: true },
    });

    let custody = null;
    if (!adoption) {
      custody = await (this.prisma.custody as any).findUnique({
        where: { id: dto.entity },
        include: { pet: true, holder: true, escrow: true },
      });
    }

    if (!adoption && !custody) {
      throw new NotFoundException('Entity not found');
    }

    const entityType = adoption ? 'ADOPTION' : 'CUSTODY';
    const entityId = adoption ? adoption.id : custody!.id;
    const escrow = adoption ? adoption.escrow : custody!.escrow;

    if (!escrow) {
      throw new BadRequestException('No active escrow found for this entity');
    }

    // Verify caller is a party to the entity
    let isParty = false;
    let counterpartyId = '';

    if (adoption) {
      if (adoption.adopterId === filerId || adoption.ownerId === filerId) {
        isParty = true;
        counterpartyId = adoption.adopterId === filerId ? adoption.ownerId : adoption.adopterId;
      }
    } else if (custody) {
      if (custody.holderId === filerId || custody.pet?.currentOwnerId === filerId) {
        isParty = true;
        counterpartyId = custody.holderId === filerId ? (custody.pet?.currentOwnerId ?? '') : custody.holderId;
      }
    }

    if (!isParty) {
      throw new NotFoundException('Entity not found');
    }

    // Check for duplicate open dispute for entity + filer
    const existingOpenDispute = await (this.prisma as any).dispute.findFirst({
      where: {
        entityId,
        filerId,
        status: 'OPEN',
      },
    });

    if (existingOpenDispute) {
      throw new ConflictException({
        statusCode: 409,
        message: 'A duplicate open dispute already exists for this entity and filer',
        error: 'DISPUTE_ALREADY_OPEN',
      });
    }

    // Perform transaction: Create dispute and flip escrow to DISPUTED
    return this.prisma.$transaction(async (tx) => {
      const dispute = await (tx as any).dispute.create({
        data: {
          entityType,
          entityId,
          escrowId: escrow.id,
          filerId,
          reason: dto.reason,
          description: dto.description,
          attachmentIds: dto.attachmentIds ? JSON.stringify(dto.attachmentIds) : null,
          status: 'OPEN',
        },
      });

      await tx.escrow.update({
        where: { id: escrow.id },
        data: { status: EscrowStatus.DISPUTED },
      });

      await this.eventsService.logEvent({
        entityType: EventEntityType.ESCROW,
        entityId: escrow.id,
        eventType: 'DISPUTE_OPENED' as EventType,
        payload: {
          disputeId: dispute.id,
          entityType,
          entityId,
          escrowId: escrow.id,
          filerId,
          reason: dto.reason,
        },
      });

      // Notify counterparty and admins (best-effort notification queue or service)
      if (counterpartyId) {
        await (this.notificationQueueService as any).enqueueNotification({
          userId: counterpartyId,
          type: 'DISPUTE_OPENED',
          title: 'Dispute Opened',
          body: `A dispute has been opened for your ${entityType.toLowerCase()} agreement.`,
          metadata: { disputeId: dispute.id, entityId },
        }).catch(() => {});
      }

      return dispute;
    });
  }
}
