import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import {
  DocumentEntityType,
  DocumentKind,
  DocumentVerificationStatus,
  EventEntityType,
  EventType,
  Prisma,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { safePathSegment } from '../common/pipes';
import { EventsService } from '../events/events.service';
import * as crypto from 'crypto';
import { UploadService } from './upload.service';
import { UploadKind } from './validators/upload-rules';

export interface CreateDocumentInput {
  file: Express.Multer.File;
  kind?: DocumentKind;
  entityType?: DocumentEntityType;
  entityId?: string | null;
  adoptionId?: string | null;
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cloudinary: CloudinaryService,
    private readonly eventsService: EventsService,
    @Optional() private uploadService?: UploadService,
  ) {}

  private uploader(): UploadService {
    if (!this.uploadService) {
      this.uploadService = new UploadService();
    }
    return this.uploadService;
  }

  async findAll(status?: string) {
    const where: Prisma.DocumentWhereInput = { deletedAt: null };
    if (status) {
      where.status = status as DocumentVerificationStatus;
    }
    return this.prisma.document.findMany({
      where,
      include: {
        adoption: {
          select: { id: true, petId: true, adopterId: true, ownerId: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(documentId: string) {
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      include: {
        adoption: {
          select: { id: true, petId: true, adopterId: true, ownerId: true },
        },
      },
    });

    if (!document || document.deletedAt) {
      throw new NotFoundException('Document not found');
    }

    return document;
  }

async verifyIntegrity(documentId: string, actorId: string) {
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      include: { adoption: true },
    });

    if (!document) {
      throw new NotFoundException('Document not found');
    }

    let currentHash = '';
    try {
      const response = await fetch(document.fileUrl);
      if (!response.ok || !response.body) {
        throw new Error(`Failed to fetch document file from storage: ${response.statusText}`);
      }
      const hashStream = crypto.createHash('sha256');
      const nodeStream = require('stream').Readable.fromWeb(response.body as any);
      await new Promise((resolve, reject) => {
        nodeStream.pipe(hashStream);
        nodeStream.on('error', reject);
        hashStream.on('finish', resolve);
      });
      currentHash = hashStream.digest('hex');
    } catch (err) {
      throw new BadRequestException('Could not retrieve stored file to verify integrity');
    }

    const storedHash = document.sha256;
    const match = storedHash ? currentHash === storedHash : false;

    await this.eventsService.logEvent({
      entityType: 'ADOPTION' as any,
      entityId: document.adoptionId,
      eventType: EventType.DOCUMENT_VERIFIED,
      actorId,
      payload: {
        documentId: document.id,
        storedHash,
        currentHash,
        match,
      },
    });

    return {
      documentId: document.id,
      storedHash,
      currentHash,
      match,
      status: match ? 'MATCH' : 'MISMATCH',
    };
  }

  async verifyDocument(documentId: string, adminId: string) {
    const doc = await this.prisma.document.findUnique({
      where: { id: documentId },
    });

    if (!doc || doc.deletedAt) {
      throw new NotFoundException('Document not found');
    }

    const updated = await this.prisma.document.update({
      where: { id: documentId },
      data: {
        status: DocumentVerificationStatus.VERIFIED,
        verificationStatus: DocumentVerificationStatus.VERIFIED,
        rejectionReason: null,
        verificationReason: null,
        verifiedAt: new Date(),
        verifiedById: adminId,
      },
    });

    if (doc.adoptionId) {
      await this.eventsService.logEvent({
        entityType: EventEntityType.ADOPTION,
        entityId: doc.adoptionId,
        eventType: EventType.DOCUMENT_VERIFIED,
        actorId: adminId,
        payload: {
          documentId,
          verifiedBy: adminId,
          action: 'DOCUMENT_VERIFIED',
        },
      });
    }

    return updated;
  }

  async rejectDocument(documentId: string, adminId: string, reason: string) {
    if (!reason || !reason.trim()) {
      throw new BadRequestException('Rejection reason is required');
    }

    const doc = await this.prisma.document.findUnique({
      where: { id: documentId },
    });

    if (!doc || doc.deletedAt) {
      throw new NotFoundException('Document not found');
    }

    const trimmedReason = reason.trim();
    const updated = await this.prisma.document.update({
      where: { id: documentId },
      data: {
        status: DocumentVerificationStatus.REJECTED,
        verificationStatus: DocumentVerificationStatus.REJECTED,
        rejectionReason: trimmedReason,
        verificationReason: trimmedReason,
        verifiedAt: new Date(),
        verifiedById: adminId,
      },
    });

    if (doc.adoptionId) {
      await this.eventsService.logEvent({
        entityType: EventEntityType.ADOPTION,
        entityId: doc.adoptionId,
        eventType: EventType.DOCUMENT_REJECTED,
        actorId: adminId,
        payload: {
          documentId,
          reason: trimmedReason,
          rejectedBy: adminId,
          action: 'DOCUMENT_REJECTED',
        },
      });
    }

    return updated;
  }
/**
   * Uploads adoption documents. All files are content-validated before any
   * asset is stored, and every document remains linked to its adoption.
   */
  async uploadDocuments(
    adoptionId: string,
    userId: string,
    userRole: UserRole,
    files: Express.Multer.File[],
    kind: UploadKind = 'document',
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('At least one document is required');
    }

    const adoption = await this.prisma.adoption.findUnique({
      where: { id: adoptionId },
    });

    if (!adoption) {
      throw new NotFoundException('Adoption not found');
    }

    const isParticipant =
      adoption.adopterId === userId ||
      adoption.ownerId === userId ||
      userRole === 'ADMIN';

    if (!isParticipant) {
      throw new ForbiddenException(
        'You are not allowed to upload documents for this adoption',
      );
    }

    // Validate the whole batch before storing anything.
    const validated = this.uploader().validateFiles(files, kind);

    const uploadedResults: {
      fileName: string;
      fileUrl: string;
      publicId: string;
      mimeType: string;
      size: number;
sha256: string;
      kind: DocumentKind;
    }[] = [];

const folder = `documents/adoptions/${safePathSegment(adoptionId)}`;
    for (const file of validated) {
      assertSupportedDocument(file);
      const hashStream = crypto.createHash('sha256');
      hashStream.update(file.buffer);
      const sha256 = hashStream.digest('hex');
      const result = await this.cloudinary.uploadDocument(file.buffer, folder);
      uploadedResults.push({
        fileName: file.fileName,
        fileUrl: result.secure_url,
        publicId: result.public_id,
        mimeType: file.mimeType,
        size: file.size,
sha256,
        sha256: file.sha256,
        kind: (Object.values(DocumentKind) as string[]).includes(kind)
          ? (kind as DocumentKind)
          : DocumentKind.OTHER,
      });
    }

const createdDocuments = await this.prisma.$transaction(async (tx) => {
      const docs: Awaited<ReturnType<typeof tx.document.create>>[] = [];
      for (const docData of uploadedResults) {
        const newDoc = await tx.document.create({
          data: {
            ...docData,
            uploadedById: userId,
            adoptionId,
            entityType: DocumentEntityType.ADOPTION,
            entityId: adoptionId,
            status: DocumentVerificationStatus.PENDING,
            verificationStatus: DocumentVerificationStatus.PENDING,
          },
        });
        docs.push(newDoc);
      }
      return docs;
    });

    for (const doc of createdDocuments) {
      await this.eventsService.logEvent({
        entityType: EventEntityType.DOCUMENT,
        entityId: doc.id,
        eventType: EventType.DOCUMENT_UPLOADED,
        actorId: userId,
        payload: {
          documentId: doc.id,
          fileName: doc.fileName,
          sha256: doc.sha256,
          adoptionId,
        },
      });
    }

    return {
      message: 'Documents uploaded successfully',
      documents: createdDocuments,
    };
  }

  /**
   * Creates a document owned by any supported entity. Used by custody,
   * dispute, message attachment and profile uploads, none of which require an
   * adoption. The polymorphic link is validated here before storing.
   */
  async createDocument(userId: string, input: CreateDocumentInput) {
    const entityType = input.entityType ?? DocumentEntityType.OTHER;
    const entityId = input.entityId ?? null;
    const kind = input.kind ?? DocumentKind.OTHER;

    await this.assertDocumentEntity(entityType, entityId);

    let adoptionId: string | null = input.adoptionId ?? null;
    if (entityType === DocumentEntityType.ADOPTION) {
      adoptionId = entityId;
    }
    if (adoptionId) {
      const adoption = await this.prisma.adoption.findUnique({
        where: { id: adoptionId },
        select: { id: true },
      });
      if (!adoption) {
        throw new NotFoundException('Adoption not found');
      }
    }

    const validated = this.uploader().validateFile(input.file, kind);
    const folder = `documents/${safePathSegment(entityType.toLowerCase())}/${
      entityId ? safePathSegment(entityId) : 'unlinked'
    }`;
    const result = await this.cloudinary.uploadDocument(
      validated.buffer,
      folder,
    );

    return this.prisma.document.create({
      data: {
        fileName: validated.fileName,
        fileUrl: result.secure_url,
        publicId: result.public_id,
        mimeType: validated.mimeType,
        size: validated.size,
        sha256: validated.sha256,
        uploadedById: userId,
        adoptionId,
        entityType,
        entityId,
        kind,
        status: DocumentVerificationStatus.PENDING,
        verificationStatus: DocumentVerificationStatus.PENDING,
      },
    });
  }

  /**
   * Validates the polymorphic owner reference. Known entity types must point
   * at an existing row; `OTHER` may be unlinked.
   */
  async assertDocumentEntity(
    entityType: DocumentEntityType,
    entityId: string | null,
  ): Promise<void> {
    if (entityType === DocumentEntityType.OTHER) {
      return;
    }

    if (!entityId || !entityId.trim()) {
      throw new BadRequestException(
        `entityId is required for entityType ${entityType}`,
      );
    }

    switch (entityType) {
      case DocumentEntityType.ADOPTION: {
        const adoption = await this.prisma.adoption.findUnique({
          where: { id: entityId },
          select: { id: true },
        });
        if (!adoption) throw new NotFoundException('Adoption not found');
        return;
      }
      case DocumentEntityType.CUSTODY: {
        const custody = await this.prisma.custody.findUnique({
          where: { id: entityId },
          select: { id: true },
        });
        if (!custody) throw new NotFoundException('Custody not found');
        return;
      }
      case DocumentEntityType.MESSAGE: {
        const message = await this.prisma.message.findUnique({
          where: { id: entityId },
          select: { id: true },
        });
        if (!message) throw new NotFoundException('Message not found');
        return;
      }
      case DocumentEntityType.PROFILE: {
        const user = await this.prisma.user.findUnique({
          where: { id: entityId },
          select: { id: true },
        });
        if (!user) throw new NotFoundException('User not found');
        return;
      }
      case DocumentEntityType.DISPUTE:
      case DocumentEntityType.HEALTH_RECORD:
        // These records live in modules that may not be enabled yet; the id
        // is still required and sanitised by the storage path above.
        return;
      default:
        throw new BadRequestException('Unsupported document entity type');
    }
  }
}
