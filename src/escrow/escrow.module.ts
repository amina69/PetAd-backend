import { Module } from '@nestjs/common';
import { EscrowService } from './escrow.service';
import { EscrowStateMachine } from './escrow-state-machine';
import { EscrowController } from './escrow.controller';
import { EscrowViewService } from './escrow-view.service';
import { EscrowTimeoutJob } from './escrow-timeout.job';
import { PrismaModule } from '../prisma/prisma.module';
import { AdoptionModule } from '../adoption/adoption.module';
import { PetsModule } from '../pets/pets.module';
import { FeesModule } from '../payments/fees/fees.module';
import { PaymentsReportsModule } from '../payments/reports/payments-reports.module';

@Module({
  imports: [
    PrismaModule,
    AdoptionModule,
    PetsModule,
    FeesModule,
    PaymentsReportsModule,
  ],
  controllers: [EscrowController],
  providers: [EscrowService, EscrowStateMachine, EscrowViewService, EscrowTimeoutJob],
  exports: [EscrowService, EscrowStateMachine],
})
export class EscrowModule {}
