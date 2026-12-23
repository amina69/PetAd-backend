import { Module } from '@nestjs/common';
import { DisputesController } from './disputes.controller';
import { DisputesService } from './disputes.service';
import { DisputeStateMachine } from './dispute-state-machine';

@Module({
  controllers: [DisputesController],
  providers: [DisputesService, DisputeStateMachine],
  exports: [DisputesService, DisputeStateMachine],
})
export class DisputesModule {}
