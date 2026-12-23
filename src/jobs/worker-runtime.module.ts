import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { configuration } from '../config/configuration';
import { WebhookRuntimeModule } from '../webhooks/webhook-runtime.module';
import { RevenueReportRuntimeModule } from '../payments/reports/revenue-report-runtime.module';
import { DataExportQueueModule } from './queues/data-export-queue.module';
import { NotificationsQueueModule } from './queues/notifications-queue.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    DataExportQueueModule,
    NotificationsQueueModule,
    WebhookRuntimeModule,
    RevenueReportRuntimeModule,
  ],
})
export class WorkerRuntimeModule {}
