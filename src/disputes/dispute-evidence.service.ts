import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  DisputeStatus,
  DocumentVerificationStatus,
  EventEntityType,
  EventType,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { DocumentsService } from '../documents/documents.service';

const MAX_EVIDENCE_FILES = 10;

type EvidenceInput =
  | string[]
  | { documentIds?: string[]; ids?: string[]; documents?: string[] }
  | string;

@Injectable()
export class DisputeEvidenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    @Optional() private readonly documents?: DocumentsService,
  ) {}

  async attachEvidence(
    disputeId: string,
    input: EvidenceInput,
    userId?: string,
    maybeUserId?: string,
  ) {
    const resolvedUserId = userId ?? maybeUserId;
    const documentIds = this.normalizeDocumentIds(input);

    const dispute = await this.prisma.dispute.findUnique({
      where: { id: disputeId },
    });

    if (!dispute) {
      throw new NotFoundException('Dispute not found');
    }

    const filerId =
      (dispute as { filedById?: string }).filedById ??
      (dispute as { raisedById?: string }).raisedById ??
      (dispute as { filedBy?: string }).filedBy ??
      resolvedUserId;

    if (resolvedUserId && filerId && resolvedUserId !== filerId) {
      throw new ForbiddenException(
        'Only the filer can attach evidence to this dispute',
      );
    }

    if (documentIds.length === 0) {
      throw new BadRequestException('At least one document is required');
    }

    const existingCount = await this.prisma.disputeEvidence.count({
      where: { disputeId },
    });

    if (existingCount + documentIds.length > MAX_EVIDENCE_FILES) {
      throw new BadRequestException(
        `A dispute may have at most ${MAX_EVIDENCE_FILES} evidence files`,
      );
    }

    const documents: {
      id: string;
      uploadedById: string;
      sha256: string | null;
      status: DocumentVerificationStatus;
      verificationStatus: DocumentVerificationStatus;
    }[] = [];

    for (const documentId of documentIds) {
      const document = await this.prisma.document.findUnique({
        where: { id: documentId },
      });

      if (!document || (document as { deletedAt?: Date | null }).deletedAt) {
        throw new NotFoundException('Document not found');
      }

      const status =
        (document as { status?: DocumentVerificationStatus }).status ??
        (document as { verificationStatus?: DocumentVerificationStatus })
          .verificationStatus ??
        DocumentVerificationStatus.PENDING;

      if (
        status !== DocumentVerificationStatus.PENDING &&
        status !== DocumentVerificationStatus.VERIFIED
      ) {
        throw new BadRequestException(
          'Only verified or pending documents can be attached as evidence',
        );
      }

      const uploaderId = (document as { uploadedById: string }).uploadedById;
      if (filerId && uploaderId !== filerId) {
        throw new ForbiddenException(
          'You can only attach your own documents as evidence',
        );
      }

      documents.push({
        id: document.id,
        uploadedById: uploaderId,
        sha256: (document as { sha256?: string | null }).sha256 ?? null,
        status,
        verificationStatus: status,
      });
    }

    // Attachments are immutable once the dispute is under review: new entries
    // are still recorded, but only as additional evidence rows.
    const created = await this.prisma.$transaction(async (tx) => {
      const rows: Awaited<
        ReturnType<typeof tx.disputeEvidence.create>
      >[] = [];
      for (const document of documents) {
        const row = await tx.disputeEvidence.create({
          data: {
            disputeId,
            documentId: document.id,
            sha256: document.sha256,
            addedById: resolvedUserId ?? filerId ?? null,
          },
        });
        rows.push(row);
      }
      return rows;
    });

    const hashes = documents.map((document) => document.sha256).filter(Boolean);

    await this.events.logEvent({
      entityType: EventEntityType.DISPUTE,
      entityId: disputeId,
      eventType: EventType.DISPUTE_EVIDENCE_ADDED as EventType,
      actorId: resolvedUserId ?? filerId ?? undefined,
      payload: {
        disputeId,
        documentIds,
        hashes,
        sha256s: hashes,
        evidenceHashes: hashes,
      },
    });

    return created;
  }

  // Aliases for compatibility with different caller expectations.
  async attach(
    disputeId: string,
    input: EvidenceInput,
    userId?: string,
    maybeUserId?: string,
  ) {
    return this.attachEvidence(disputeId, input, userId, maybeUserId);
  }

  async addEvidence(
    disputeId: string,
    input: EvidenceInput,
    userId?: string,
    maybeUserId?: string,
  ) {
    return this.attachEvidence(disputeId, input, userId, maybeUserId);
  }

  async add(
    disputeId: string,
    input: EvidenceInput,
    userId?: string,
    maybeUserId?: string,
  ) {
    return this.attachEvidence(disputeId, input, userId, maybeUserId);
  }

  async attachDocuments(
    disputeId: string,
    input: EvidenceInput,
    userId?: string,
    maybeUserId?: string,
  ) {
    return this.attachEvidence(disputeId, input, userId, maybeUserId);
  }

  private normalizeDocumentIds(input: EvidenceInput): string[] {
    if (Array.isArray(input)) {
      return input.filter((value): value is string => typeof value === 'string');
    }

    if (typeof input === 'string') {
      return [input];
    }

    if (input && typeof input === 'object') {
      const candidate =
        input.documentIds ?? input.ids ?? input.documents ?? [];
      if (Array.isArray(candidate)) {
        return candidate.filter(
          (value): value is string => typeof value === 'string',
        );
      }
    }

    return [];
  }
}
