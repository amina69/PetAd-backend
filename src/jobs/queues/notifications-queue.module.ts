

import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EmailModule } from '../../email/email.module';
import { LoggingModule } from '../../logging/logging.module';
import { QueueInfrastructureModule } from './queue-infrastructure.module';
import { NotificationProcessor } from '../processors/notification.processor';
import { NotificationQueueService } from '../services/notification-queue.service';
import { NotificationWorker } from '../workers/notification.worker';
import { NotificationPreferencesModule } from '../../notifications/notification-preferences.module';
import { NotificationPreferencesService } from '../../notifications/notification-preferences.service';

@Module({
  imports: [
    ConfigModule,
    EmailModule,
    LoggingModule,
    QueueInfrastructureModule,
    NotificationPreferencesModule,
  ],
  providers: [
    NotificationProcessor,
    NotificationQueueService,
    NotificationWorker,
    NotificationPreferencesService,
  ],
  exports: [NotificationProcessor, NotificationQueueService, NotificationPreferencesService],
})
export class NotificationsQueueModule {}
