import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { EventsModule } from '../events/events.module';
import { DocumentsModule } from '../documents/documents.module';
import { DisputeEvidenceService } from './dispute-evidence.service';

@Module({
  imports: [PrismaModule, EventsModule, DocumentsModule],
  providers: [DisputeEvidenceService],
  exports: [DisputeEvidenceService],
})
export class DisputesModule {}
EOF
echo done