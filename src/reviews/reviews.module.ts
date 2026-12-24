import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { EventsModule } from '../events/events.module';
import { TrustModule } from '../trust/trust.module';
import { ReviewsController } from './reviews.controller';
import { EmailModule } from '../email/email.module';
import { ReviewModerationController } from './review-moderation.controller';
import { ReviewModerationService } from './review-moderation.service';
import { ReviewsService } from './reviews.service';

@Module({
  imports: [PrismaModule, EventsModule, TrustModule, EmailModule],
  controllers: [ReviewsController, ReviewModerationController],
  providers: [ReviewsService, ReviewModerationService],
  exports: [ReviewsService],
})
export class ReviewsModule {}
