import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AuditLogController } from './audit-log.controller';
import { AdminStatsController } from './admin-stats.controller';
import { AdminApprovalsController } from './admin-approvals.controller';
import { AdminApprovalsService } from './services/admin-approvals.service';
import { EventReplayService } from './services/event-replay.service';
import { AuditLogService } from './services/audit-log.service';
import { AdminStatsService } from './services/admin-stats.service';
import { PrismaModule } from '../prisma/prisma.module';
import { LoggingModule } from '../logging/logging.module';

@Module({
  imports: [PrismaModule, LoggingModule],
  controllers: [AdminController, AuditLogController, AdminStatsController, AdminApprovalsController],
  providers: [EventReplayService, AuditLogService, AdminStatsService, AdminApprovalsService],
  providers: [EventReplayService, AuditLogService, AdminStatsService],
  exports: [EventReplayService, AuditLogService, AdminStatsService],
})
export class AdminModule {}
