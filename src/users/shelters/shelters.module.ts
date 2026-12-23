import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { EventsModule } from '../../events/events.module';
import { SheltersController } from './shelters.controller';
import { SheltersService } from './shelters.service';
import { VerifiedShelterGuard } from './verified-shelter.guard';

@Module({
  imports: [PrismaModule, EventsModule],
  controllers: [SheltersController],
  providers: [SheltersService, VerifiedShelterGuard],
  exports: [SheltersService, VerifiedShelterGuard],
})
export class SheltersModule {}
