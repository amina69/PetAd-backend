import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AnalyticsController } from './analytics.controller';
import { GeoAnalyticsController } from './geo-analytics.controller';
import { GeoAnalyticsService } from './geo-analytics.service';
import { AdoptionAnalyticsService } from './adoption-analytics.service';
import { DailyAggregatesProjectionService } from './projections/daily-aggregates.projection';

@Module({
  imports: [PrismaModule],
  controllers: [AnalyticsController, GeoAnalyticsController],
  providers: [
    AdoptionAnalyticsService,
    DailyAggregatesProjectionService,
    GeoAnalyticsService,
  ],
  exports: [AdoptionAnalyticsService, DailyAggregatesProjectionService],
})
export class AnalyticsModule {}
