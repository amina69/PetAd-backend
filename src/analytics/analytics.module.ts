import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AnalyticsController } from './analytics.controller';
import { PlatformOverviewController } from './platform-overview.controller';
import { PlatformOverviewService } from './platform-overview.service';
import { AdoptionAnalyticsService } from './adoption-analytics.service';
import { DailyAggregatesProjectionService } from './projections/daily-aggregates.projection';

@Module({
  imports: [PrismaModule],
  controllers: [AnalyticsController, PlatformOverviewController],
  providers: [
    PlatformOverviewService,
    AdoptionAnalyticsService,
    DailyAggregatesProjectionService,
  ],
  exports: [AdoptionAnalyticsService, DailyAggregatesProjectionService],
})
export class AnalyticsModule {}
