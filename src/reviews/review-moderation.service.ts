import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EventEntityType, EventType, ReviewVisibility } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TrustScoreService } from '../trust/trust-score.service';
import { EmailService } from '../email/email.service';

const visibilityFor = {
  hide: ReviewVisibility.HIDDEN,
  restore: ReviewVisibility.VISIBLE,
  delete: ReviewVisibility.DELETED,
} as const;

@Injectable()
export class ReviewModerationService {
  private readonly logger = new Logger(ReviewModerationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly trust: TrustScoreService,
    private readonly email: EmailService,
  ) {}

  async list(page: number, limit: number) {
    const where = { resolvedAt: null };
    const [reports, total] = await this.prisma.$transaction([
      this.prisma.reviewReport.findMany({
        where,
        include: { review: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.reviewReport.count({ where }),
    ]);
    return { reports, total, page, limit };
  }

  async decide(
    id: string,
    adminId: string,
    action: keyof typeof visibilityFor,
    reason: string,
  ) {
    const visibility = visibilityFor[action];
    const { reviewer, subjectId, changed } = await this.prisma.$transaction(
      async (tx) => {
        const review = await tx.review.findUnique({
          where: { id },
          select: {
            visibility: true,
            subjectId: true,
            reviewer: { select: { email: true, status: true } },
          },
        });
        if (!review) throw new NotFoundException('Review not found');
        if (
          review.visibility === ReviewVisibility.DELETED &&
          action !== 'delete'
        ) {
          throw new ConflictException(
            'Deleted reviews are retained for audit and cannot be restored',
          );
        }
        const update = await tx.review.updateMany({
          where: { id, visibility: review.visibility },
          data: { visibility },
        });
        if (!update.count)
          throw new ConflictException('Review changed; reload and retry');
        const reports = await tx.reviewReport.updateMany({
          where: { reviewId: id, resolvedAt: null },
          data: { resolvedAt: new Date() },
        });
        if (review.visibility === visibility && !reports.count)
          return { ...review, changed: false };
        await tx.eventLog.create({
          data: {
            entityType: EventEntityType.REVIEW,
            entityId: id,
            eventType: EventType.REVIEW_MODERATED,
            actorId: adminId,
            payload: {
              action,
              previousVisibility: review.visibility,
              visibility,
              reason,
              subjectId: review.subjectId,
            },
          },
        });
        return { ...review, changed: true };
      },
    );
    if (changed) {
      try {
        await this.trust.recomputeUser(subjectId);
      } catch {
        this.logger.warn(
          'Could not refresh trust score after review moderation; scheduled recomputation can retry',
        );
      }
      if (reviewer.email && reviewer.status === 'ACTIVE') {
        try {
          await this.email.sendTransactionalEmail({
            to: reviewer.email,
            subject: 'Your PetAd review was moderated',
            text: `PetAd updated the visibility of your review to ${visibility.toLowerCase()}. Reason: ${reason}`,
          });
        } catch {
          this.logger.warn(
            'Could not notify reviewer of the moderation decision',
          );
        }
      }
    }
    return { id, visibility, changed };
  }
}
