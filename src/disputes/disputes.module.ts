import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { EventsModule } from '../events/events.module';
import { DocumentsModule } from '../documents/documents.module';
import { DisputesController } from './disputes.controller';
import { DisputesService } from './disputes.service';
import { DisputeStateMachine } from './dispute-state-machine';
import { DisputeEvidenceService } from './dispute-evidence.service';

@Module({
  imports: [PrismaModule, EventsModule, DocumentsModule],
  controllers: [DisputesController],
  providers: [DisputesService, DisputeStateMachine, DisputeEvidenceService],
  exports: [DisputesService, DisputeStateMachine, DisputeEvidenceService],
})
export class DisputesModule {}
