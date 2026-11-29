import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  EventEntityType,
  EventType,
  Prisma,
  ReviewReportStatus,
  ReviewStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TrustProjectionService } from '../trust/trust-projection.service';
import { ReviewSummaryService } from './review-summary.service';
import { ModerationQueueDto } from './dto/moderation-queue.dto';

export type ModerationAction = 'HIDE' | 'RESTORE' | 'DELETE';

/**
 * Review moderation on top of the review service.
 *
 * Reporting a review is handled by `ReviewsService.report`; this service owns
 * the admin side: the queue of open reports and the hide/restore/delete
 * decisions. Moderation never deletes content, it moves a review between
 * statuses so the decision stays auditable, and it keeps the subject's rating
 * summary and badge inputs in sync.
 */
@Injectable()
export class ReviewModerationService {
  private readonly logger = new Logger(ReviewModerationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly notifications: NotificationsService,
    private readonly summary: ReviewSummaryService,
    private readonly trustProjection: TrustProjectionService,
  ) {}

  /** Admin queue of reported reviews. */
  async queue(query: ModerationQueueDto) {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 100);
    const status = query.status ?? ReviewReportStatus.OPEN;

    const where: Prisma.ReviewReportWhereInput = { status };

    const [reports, total] = await Promise.all([
      this.prisma.reviewReport.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          review: {
            select: {
              id: true,
              rating: true,
              title: true,
              body: true,
              status: true,
              reviewerId: true,
              subjectId: true,
              createdAt: true,
            },
          },
        },
      }),
      this.prisma.reviewReport.count({ where }),
    ]);

    return {
      data: reports.map((report) => ({
        id: report.id,
        reason: report.reason,
        details: report.details,
        status: report.status,
        createdAt: report.createdAt,
        reporterId: report.reporterId,
        review: report.review,
      })),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 0,
        hasNextPage: page * limit < total,
        hasPreviousPage: page > 1,
      },
    };
  }

  async hide(reviewId: string, moderatorId: string, reason: string) {
    return this.moderate(reviewId, moderatorId, 'HIDE', reason);
  }

  async restore(reviewId: string, moderatorId: string, reason: string) {
    return this.moderate(reviewId, moderatorId, 'RESTORE', reason);
  }

  /**
   * Removes a review from public view. The row and its content are retained
   * (status DELETED) so moderation remains auditable.
   */
  async remove(reviewId: string, moderatorId: string, reason: string) {
    return this.moderate(reviewId, moderatorId, 'DELETE', reason);
  }

  private async moderate(
    reviewId: string,
    moderatorId: string,
    action: ModerationAction,
    rawReason: string,
  ) {
    const reason = (rawReason ?? '').trim();

    const review = await this.prisma.review.findUnique({
      where: { id: reviewId },
      select: {
        id: true,
        status: true,
        reviewerId: true,
        subjectId: true,
      },
    });

    if (
      !review ||
      (review.status === ReviewStatus.DELETED && action !== 'DELETE')
    ) {
      throw new NotFoundException('Review not found');
    }

    const targetStatus: ReviewStatus =
      action === 'HIDE'
        ? ReviewStatus.HIDDEN
        : action === 'RESTORE'
          ? ReviewStatus.VISIBLE
          : ReviewStatus.DELETED;

    if (review.status === targetStatus) {
      throw new ConflictException({
        code: 'REVIEW_ALREADY_IN_STATE',
        message: `Review is already ${targetStatus.toLowerCase()}`,
      });
    }

    const updated = await this.prisma.review.update({
      where: { id: reviewId },
      data: {
        status: targetStatus,
        moderationReason: reason,
        moderatedById: moderatorId,
        moderatedAt: new Date(),
      },
    });

    if (action !== 'RESTORE') {
      await this.prisma.reviewReport.updateMany({
        where: { reviewId, status: ReviewReportStatus.OPEN },
        data: {
          status: ReviewReportStatus.RESOLVED,
          resolvedById: moderatorId,
          resolutionNote: reason,
          resolvedAt: new Date(),
        },
      });
    }

    // Hidden/deleted reviews must no longer influence the public rating, and
    // the trust inputs (badges) are refreshed for the review subject.
    const ratingSummary = await this.summary.recompute(review.subjectId);
    await this.trustProjection.recalculate(review.subjectId);

    const eventType =
      action === 'HIDE'
        ? EventType.REVIEW_HIDDEN
        : action === 'RESTORE'
          ? EventType.REVIEW_RESTORED
          : EventType.REVIEW_DELETED;

    await this.events.logEvent({
      entityType: EventEntityType.REVIEW,
      entityId: reviewId,
      eventType,
      actorId: moderatorId,
      payload: {
        reason,
        subjectId: review.subjectId,
        status: targetStatus,
      },
    });

    const outcomeText: Record<ModerationAction, string> = {
      HIDE: 'hidden',
      RESTORE: 'restored',
      DELETE: 'removed',
    };

    await this.notifications.notifyUser(review.reviewerId, {
      subject: `Your review was ${outcomeText[action]}`,
      text: `A moderator ${outcomeText[action]} your review. Reason: ${reason}`,
    });

    this.logger.log(
      `Review ${reviewId} ${outcomeText[action]} by ${moderatorId} (${reason})`,
    );

    return {
      id: updated.id,
      status: updated.status,
      moderationReason: updated.moderationReason,
      moderatedAt: updated.moderatedAt,
      subjectId: review.subjectId,
      ratingSummary,
    };
  }
}
