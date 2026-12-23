import { Module } from '@nestjs/common';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { DocumentLinkSigningService } from './document-link-signing.service';
import { PrismaModule } from '../prisma/prisma.module';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { EventsModule } from '../events/events.module';

@Module({
  imports: [PrismaModule, CloudinaryModule, EventsModule],
  controllers: [DocumentsController],
  providers: [DocumentsService, DocumentLinkSigningService],
  exports: [DocumentsService],
})
export class DocumentsModule {}
