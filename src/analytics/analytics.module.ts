import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AnalyticsController } from './analytics.controller';
import { ShelterMetricsController } from './shelter-metrics.controller';
import { ShelterMetricsService } from './shelter-metrics.service';
import { AdoptionAnalyticsService } from './adoption-analytics.service';
import { DailyAggregatesProjectionService } from './projections/daily-aggregates.projection';

@Module({
  imports: [PrismaModule],
  controllers: [AnalyticsController, ShelterMetricsController],
  providers: [
    ShelterMetricsService,
    AdoptionAnalyticsService,
    DailyAggregatesProjectionService,
  ],
  exports: [AdoptionAnalyticsService, DailyAggregatesProjectionService],
})
export class AnalyticsModule {}
