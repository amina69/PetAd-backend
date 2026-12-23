import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AuditLogController } from './audit-log.controller';
import { AdminStatsController } from './admin-stats.controller';
import { AdminQueuesController } from './admin-queues.controller';
import { EventReplayService } from './services/event-replay.service';
import { AuditLogService } from './services/audit-log.service';
import { AdminStatsService } from './services/admin-stats.service';
import { AdminQueuesService } from './services/admin-queues.service';
import { PrismaModule } from '../prisma/prisma.module';
import { LoggingModule } from '../logging/logging.module';

@Module({
  imports: [PrismaModule, LoggingModule],
  controllers: [AdminController, AuditLogController, AdminStatsController, AdminQueuesController],
  providers: [EventReplayService, AuditLogService, AdminStatsService, AdminQueuesService],
  exports: [EventReplayService, AuditLogService, AdminStatsService, AdminQueuesService],
})
export class AdminModule {}
