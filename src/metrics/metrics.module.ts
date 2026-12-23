import { ConfigModule } from '@nestjs/config';
import { QueueMonitorService } from '../jobs/monitoring/queue-monitor.service';
import { Global, Module } from '@nestjs/common';
import { MetricsService } from './metrics.service';
import { MetricsCollector } from './metrics.collector';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [MetricsService, MetricsCollector, QueueMonitorService],
  exports: [MetricsService, MetricsCollector],
})
export class MetricsModule {}
