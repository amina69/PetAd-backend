import { Module } from '@nestjs/common';
import { RevenueReportController } from './revenue-report.controller';
import { RevenueReportRuntimeModule } from './revenue-report-runtime.module';

@Module({
  imports: [RevenueReportRuntimeModule],
  controllers: [RevenueReportController],
  exports: [RevenueReportRuntimeModule],
})
export class PaymentsReportsModule {}
