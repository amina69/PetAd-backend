import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AdoptionStatus,
  DocumentVerificationStatus,
  EscrowStatus,
  Prisma,
  UserRole,
  UserStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import {
  assertSupportedDocument,
  safePathSegment,
  sanitizeFileName,
} from '../common/pipes';
import { EventsService } from '../events/events.service';
import { ErrorCode } from '../common/exceptions/error-codes';
import {
  enforcePolicy,
  loadAdoptionForActor,
} from '../common/policies/policy-loader';
import {
  PolicyAction,
  PolicyActor,
  PolicySubject,
} from '../common/policies/policy.types';
import { DocumentLinkSigningService } from './document-link-signing.service';

/**
 * Fields a document response may carry. The storage URL and public id are
 * deliberately absent: files are only reachable through short-lived signed
 * links (GET /documents/:id/download-url).
 */
export const DOCUMENT_RESPONSE_SELECT = {
  id: true,
  fileName: true,
  mimeType: true,
  size: true,
  uploadedById: true,
  adoptionId: true,
  verificationStatus: true,
  verifiedAt: true,
  verificationReason: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.DocumentSelect;

/** Entity types a document can be attached to. */
export const DOCUMENT_ENTITY_TYPES = ['ADOPTION'] as const;
export type DocumentEntityType = (typeof DOCUMENT_ENTITY_TYPES)[number];

/** Adoption statuses in which the application is still being reviewed. */
const IN_REVIEW_ADOPTION_STATUSES: AdoptionStatus[] = [
  AdoptionStatus.REQUESTED,
  AdoptionStatus.PENDING,
];

/** Adoptions whose documents may be deleted: not in review, no open dispute. */
const DELETABLE_ADOPTION: Prisma.AdoptionWhereInput = {
  status: { notIn: IN_REVIEW_ADOPTION_STATUSES },
  OR: [
    { escrowId: null },
    { escrow: { status: { not: EscrowStatus.DISPUTED } } },
  ],
};

interface DeletionContext {
  status: AdoptionStatus;
  escrow: { status: EscrowStatus } | null;
}

function notFound(): NotFoundException {
  return new NotFoundException('Document not found');
}

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cloudinary: CloudinaryService,
    private readonly eventsService: EventsService,
    private readonly links: DocumentLinkSigningService,
    private readonly config: ConfigService,
  ) {}

  /** Admin verification queue, newest first. */
  async findAll(status?: string) {
    if (
      status !== undefined &&
      !Object.values(DocumentVerificationStatus).includes(
        status as DocumentVerificationStatus,
      )
    ) {
      throw new BadRequestException(
        `status must be one of ${Object.values(DocumentVerificationStatus).join(', ')}`,
      );
    }

    return this.prisma.document.findMany({
      where: {
        deletedAt: null,
        ...(status && {
          verificationStatus: status as DocumentVerificationStatus,
        }),
      },
      select: {
        ...DOCUMENT_RESPONSE_SELECT,
        adoption: {
          select: { id: true, petId: true, adopterId: true, ownerId: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Documents attached to an entity. The caller must be able to see the
   * entity itself (a party to the adoption, or an admin); otherwise 404.
   */
  async listForEntity(
    entityType: DocumentEntityType,
    entityId: string,
    actor: PolicyActor,
  ) {
    if (entityType !== 'ADOPTION') {
      throw new BadRequestException(
        `entityType must be one of ${DOCUMENT_ENTITY_TYPES.join(', ')}`,
      );
    }
    await loadAdoptionForActor(this.prisma, actor, entityId);

    return this.prisma.document.findMany({
      where: { adoptionId: entityId, deletedAt: null },
      select: DOCUMENT_RESPONSE_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
  }

  async findOne(documentId: string) {
    const document = await this.prisma.document.findFirst({
      where: { id: documentId, deletedAt: null },
      select: {
        ...DOCUMENT_RESPONSE_SELECT,
        adoption: {
          select: { id: true, petId: true, adopterId: true, ownerId: true },
        },
      },
    });
    if (!document) throw notFound();
    return document;
  }

  /**
   * Mint a fresh signed link for one download. Called after the policy guard
   * has confirmed the caller may read the document. Links are never stored
   * or reused: each call returns a new one that expires after the TTL.
   */
  createDownloadUrl(documentId: string, userId: string) {
    const { token, expiresAt } = this.links.sign(documentId, userId);
    const apiPrefix = this.config.get<string>('apiPrefix', 'api/v1');
    return {
      url: `/${apiPrefix}/documents/download/${token}`,
      expiresAt: expiresAt.toISOString(),
      expiresInSeconds: this.links.ttlSeconds,
    };
  }

  /**
   * Resolve a signed link to the file. Access is checked again here, so a
   * link stops working as soon as the document is deleted or the requester
   * loses access, even before it expires.
   */
  async download(token: string) {
    const link = this.links.verify(token);

    const user = await this.prisma.user.findUnique({
      where: { id: link.userId },
      select: { id: true, role: true, status: true },
    });
    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException({
        code: ErrorCode.DOCUMENT_LINK_INVALID,
        message: 'Invalid document download link',
      });
    }
    await enforcePolicy(
      this.prisma,
      {
        action: PolicyAction.READ,
        subject: PolicySubject.DOCUMENT,
        param: 'id',
      },
      { userId: user.id, role: user.role },
      link.documentId,
    );

    const document = await this.prisma.document.findFirst({
      where: { id: link.documentId, deletedAt: null },
      select: { fileName: true, mimeType: true, fileUrl: true },
    });
    if (!document) throw notFound();

    let buffer: Buffer;
    try {
      buffer = await this.cloudinary.downloadDocument(document.fileUrl);
    } catch (error) {
      this.logger.error(
        `Document download failed | documentId=${link.documentId} | reason=${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw new ServiceUnavailableException('Document storage is unavailable');
    }

    return {
      buffer,
      fileName: document.fileName,
      mimeType: document.mimeType,
    };
  }

  /**
   * Soft delete. Refused with 409 while the document backs an application
   * that is still being reviewed or an adoption with an open dispute.
   */
  async softDelete(documentId: string, actorId: string) {
    const document = await this.prisma.document.findFirst({
      where: { id: documentId, deletedAt: null },
      select: {
        adoptionId: true,
        adoption: {
          select: { status: true, escrow: { select: { status: true } } },
        },
      },
    });
    if (!document) throw notFound();
    this.assertDeletable(document.adoption);

    // The same conditions are repeated in the write so a status change
    // between the check and the update cannot slip through.
    const deletedAt = new Date();
    const { count } = await this.prisma.document.updateMany({
      where: { id: documentId, deletedAt: null, adoption: DELETABLE_ADOPTION },
      data: { deletedAt, deletedById: actorId },
    });
    if (count === 0) {
      const current = await this.prisma.document.findFirst({
        where: { id: documentId, deletedAt: null },
        select: {
          adoption: {
            select: { status: true, escrow: { select: { status: true } } },
          },
        },
      });
      if (!current) throw notFound();
      this.assertDeletable(current.adoption);
      throw new ConflictException('Document could not be deleted; retry');
    }

    await this.eventsService.logEvent({
      entityType: 'ADOPTION',
      entityId: document.adoptionId,
      eventType: 'DOCUMENT_DELETED',
      actorId,
      payload: { documentId, deletedBy: actorId },
    });

    return { id: documentId, deletedAt: deletedAt.toISOString() };
  }

  async verifyDocument(documentId: string, adminId: string) {
    const document = await this.findPendingForReview(documentId);

    const updated = await this.prisma.document.update({
      where: { id: documentId },
      data: {
        verificationStatus: DocumentVerificationStatus.VERIFIED,
        verifiedAt: new Date(),
        verifiedById: adminId,
        verificationReason: null,
      },
      select: DOCUMENT_RESPONSE_SELECT,
    });

    await this.eventsService.logEvent({
      entityType: 'ADOPTION',
      entityId: document.adoptionId,
      eventType: 'DOCUMENT_VERIFIED',
      actorId: adminId,
      // subjectId credits the uploader (not the reviewing admin) in the
      // trust projection.
      payload: {
        documentId,
        verifiedBy: adminId,
        subjectId: document.uploadedById,
        action: 'DOCUMENT_VERIFIED',
      },
    });

    return updated;
  }

  async rejectDocument(documentId: string, adminId: string, reason: string) {
    if (!reason || !reason.trim()) {
      throw new BadRequestException('Rejection reason is required');
    }
    const document = await this.findPendingForReview(documentId);

    const updated = await this.prisma.document.update({
      where: { id: documentId },
      data: {
        verificationStatus: DocumentVerificationStatus.REJECTED,
        verifiedAt: null,
        verifiedById: adminId,
        verificationReason: reason.trim(),
      },
      select: DOCUMENT_RESPONSE_SELECT,
    });

    await this.eventsService.logEvent({
      entityType: 'ADOPTION',
      entityId: document.adoptionId,
      eventType: 'DOCUMENT_REJECTED',
      actorId: adminId,
      payload: {
        documentId,
        reason: reason.trim(),
        rejectedBy: adminId,
        action: 'DOCUMENT_REJECTED',
      },
    });

    return updated;
  }

  async uploadDocuments(
    adoptionId: string,
    userId: string,
    userRole: UserRole,
    files: Express.Multer.File[],
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('At least one document is required');
    }

    const adoption = await this.prisma.adoption.findUnique({
      where: { id: adoptionId },
      select: { adopterId: true, ownerId: true },
    });

    if (!adoption) {
      throw new NotFoundException('Adoption not found');
    }

    const isParticipant =
      adoption.adopterId === userId ||
      adoption.ownerId === userId ||
      userRole === UserRole.ADMIN;

    if (!isParticipant) {
      throw new ForbiddenException(
        'You are not allowed to upload documents for this adoption',
      );
    }

    const uploadedResults: {
      fileName: string;
      fileUrl: string;
      publicId: string;
      mimeType: string;
      size: number;
    }[] = [];

    for (const file of files) {
      assertSupportedDocument(file);
      const result = await this.cloudinary.uploadDocument(
        file.buffer,
        `adoptions/${safePathSegment(adoptionId)}`,
      );

      uploadedResults.push({
        fileName: sanitizeFileName(file.originalname),
        fileUrl: result.secure_url,
        publicId: result.public_id,
        mimeType: file.mimetype,
        size: file.size,
      });
    }

    const createdDocuments = await this.prisma.$transaction(async (tx) => {
      const docs: Prisma.DocumentGetPayload<{
        select: typeof DOCUMENT_RESPONSE_SELECT;
      }>[] = [];
      for (const docData of uploadedResults) {
        docs.push(
          await tx.document.create({
            data: { ...docData, uploadedById: userId, adoptionId },
            select: DOCUMENT_RESPONSE_SELECT,
          }),
        );
      }
      return docs;
    });

    return {
      message: 'Documents uploaded successfully',
      documents: createdDocuments,
    };
  }

  private assertDeletable(adoption: DeletionContext): void {
    if (adoption.escrow?.status === EscrowStatus.DISPUTED) {
      throw new ConflictException({
        code: ErrorCode.DOCUMENT_UNDER_DISPUTE,
        message:
          'This document is evidence in an open dispute and cannot be deleted until the dispute is resolved.',
      });
    }
    if (IN_REVIEW_ADOPTION_STATUSES.includes(adoption.status)) {
      throw new ConflictException({
        code: ErrorCode.DOCUMENT_UNDER_REVIEW,
        message:
          'This document is attached to an application that is still being reviewed and cannot be deleted.',
      });
    }
  }

  private async findPendingForReview(documentId: string) {
    const document = await this.prisma.document.findFirst({
      where: { id: documentId, deletedAt: null },
      select: {
        adoptionId: true,
        uploadedById: true,
        verificationStatus: true,
      },
    });
    if (!document) throw notFound();
    if (document.verificationStatus !== DocumentVerificationStatus.PENDING) {
      throw new ConflictException(
        `Document is already ${document.verificationStatus}`,
      );
    }
    return document;
  }
}
