import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { EventsModule } from '../events/events.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TrustModule } from '../trust/trust.module';
import { ReviewsController } from './reviews.controller';
import { ReviewsService } from './reviews.service';
import { ReviewModerationController } from './review-moderation.controller';
import { ReviewModerationService } from './review-moderation.service';
import { ReviewSummaryService } from './review-summary.service';

@Module({
  imports: [PrismaModule, EventsModule, NotificationsModule, TrustModule],
  controllers: [ReviewsController, ReviewModerationController],
  providers: [ReviewsService, ReviewModerationService, ReviewSummaryService],
  exports: [ReviewsService, ReviewModerationService, ReviewSummaryService],
})
export class ReviewsModule {}
