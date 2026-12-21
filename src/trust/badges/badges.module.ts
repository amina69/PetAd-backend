import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { BadgesService } from './badges.service';

@Module({
  imports: [PrismaModule],
  providers: [BadgesService],
  exports: [BadgesService],
})
export class BadgesModule {}
