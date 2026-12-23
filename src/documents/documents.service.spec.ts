import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { DocumentsService } from './documents.service';
import { DocumentLinkSigningService } from './document-link-signing.service';

function conflictCode(error: unknown): string | undefined {
  return ((error as ConflictException).getResponse() as { code?: string }).code;
}

describe('DocumentsService', () => {
  let prisma: {
    document: Record<string, jest.Mock>;
    adoption: Record<string, jest.Mock>;
    user: Record<string, jest.Mock>;
    $transaction: jest.Mock;
  };
  let cloudinary: { downloadDocument: jest.Mock; uploadDocument: jest.Mock };
  let events: { logEvent: jest.Mock };
  let links: DocumentLinkSigningService;
  let service: DocumentsService;

  const config = {
    get: jest.fn((key: string, fallback?: unknown) =>
      key === 'jwtSecret'
        ? 'test-secret-that-is-long-enough-for-hmac'
        : fallback,
    ),
  };

  beforeEach(() => {
    prisma = {
      document: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
        findFirstOrThrow: jest.fn(),
        update: jest.fn().mockResolvedValue({ id: 'doc-1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn(),
      },
      adoption: {
        findFirstOrThrow: jest.fn().mockResolvedValue({
          id: 'adoption-1',
          adopterId: 'adopter',
          ownerId: 'owner',
        }),
        findUnique: jest.fn(),
      },
      user: { findUnique: jest.fn() },
      $transaction: jest.fn(),
    };
    cloudinary = {
      downloadDocument: jest.fn().mockResolvedValue(Buffer.from('%PDF-1.7')),
      uploadDocument: jest.fn(),
    };
    events = { logEvent: jest.fn().mockResolvedValue({}) };
    links = new DocumentLinkSigningService(config as never);
    service = new DocumentsService(
      prisma as never,
      cloudinary as never,
      events as never,
      links,
      config as never,
    );
  });

  describe('listForEntity', () => {
    it('lists live documents of an adoption the caller is party to, without storage URLs', async () => {
      await service.listForEntity('ADOPTION', 'adoption-1', {
        userId: 'adopter',
        role: 'USER',
      });

      expect(prisma.adoption.findFirstOrThrow).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'adoption-1',
            OR: [{ adopterId: 'adopter' }, { ownerId: 'adopter' }],
          },
        }),
      );
      const [[args]] = prisma.document.findMany.mock.calls as [
        [{ where: unknown; select: Record<string, boolean> }],
      ];
      expect(args.where).toEqual({ adoptionId: 'adoption-1', deletedAt: null });
      expect(args.select.fileUrl).toBeUndefined();
      expect(args.select.publicId).toBeUndefined();
    });
  });

  describe('signed downloads', () => {
    it('returns a fresh relative URL on every call', () => {
      const first = service.createDownloadUrl('doc-1', 'adopter');
      const second = service.createDownloadUrl('doc-1', 'adopter');

      expect(first.url).toMatch(
        /^\/api\/v1\/documents\/download\/[\w-]+\.[\w-]+$/,
      );
      expect(first.url).not.toBe(second.url);
      expect(first.expiresInSeconds).toBe(120);
    });

    it('streams the file after re-checking access', async () => {
      const { url } = service.createDownloadUrl('doc-1', 'adopter');
      const token = url.split('/').pop() as string;
      prisma.user.findUnique.mockResolvedValue({
        id: 'adopter',
        role: 'USER',
        status: 'ACTIVE',
      });
      prisma.document.findFirstOrThrow.mockResolvedValue({
        id: 'doc-1',
        uploadedById: 'adopter',
        adoption: { adopterId: 'adopter', ownerId: 'owner' },
      });
      prisma.document.findFirst.mockResolvedValue({
        fileName: 'contract.pdf',
        mimeType: 'application/pdf',
        fileUrl: 'https://res.cloudinary.com/demo/raw/upload/contract',
      });

      const file = await service.download(token);

      expect(file).toMatchObject({
        fileName: 'contract.pdf',
        mimeType: 'application/pdf',
      });
      expect(prisma.document.findFirstOrThrow).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'doc-1',
            deletedAt: null,
          }) as unknown,
        }),
      );
    });

    it('refuses a link for a suspended requester', async () => {
      const { url } = service.createDownloadUrl('doc-1', 'adopter');
      prisma.user.findUnique.mockResolvedValue({
        id: 'adopter',
        role: 'USER',
        status: 'SUSPENDED',
      });

      await expect(
        service.download(url.split('/').pop() as string),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(cloudinary.downloadDocument).not.toHaveBeenCalled();
    });

    it('reports a storage outage as 503', async () => {
      const { url } = service.createDownloadUrl('doc-1', 'admin');
      prisma.user.findUnique.mockResolvedValue({
        id: 'admin',
        role: 'ADMIN',
        status: 'ACTIVE',
      });
      prisma.document.findFirstOrThrow.mockResolvedValue({
        id: 'doc-1',
        uploadedById: 'x',
        adoption: null,
      });
      prisma.document.findFirst.mockResolvedValue({
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        fileUrl: 'https://res.cloudinary.com/demo/raw/upload/a',
      });
      cloudinary.downloadDocument.mockRejectedValue(new Error('timeout'));

      await expect(
        service.download(url.split('/').pop() as string),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  describe('softDelete', () => {
    function withAdoption(
      status: string,
      escrow: { status: string } | null = null,
    ) {
      prisma.document.findFirst.mockResolvedValue({
        adoptionId: 'adoption-1',
        adoption: { status, escrow },
      });
    }

    it.each(['REQUESTED', 'PENDING'])(
      'refuses with 409 DOCUMENT_UNDER_REVIEW while the application is %s',
      async (status) => {
        withAdoption(status);
        const error = await service
          .softDelete('doc-1', 'adopter')
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ConflictException);
        expect(conflictCode(error)).toBe('DOCUMENT_UNDER_REVIEW');
        expect(prisma.document.updateMany).not.toHaveBeenCalled();
      },
    );

    it('refuses with 409 DOCUMENT_UNDER_DISPUTE while a dispute is open', async () => {
      withAdoption('ESCROW_FUNDED', { status: 'DISPUTED' });
      const error = await service
        .softDelete('doc-1', 'adopter')
        .catch((e: unknown) => e);
      expect(conflictCode(error)).toBe('DOCUMENT_UNDER_DISPUTE');
    });

    it('soft deletes otherwise, guarding the same rules in the write', async () => {
      withAdoption('COMPLETED', { status: 'RELEASED' });

      const result = await service.softDelete('doc-1', 'adopter');

      expect(result.id).toBe('doc-1');
      expect(prisma.document.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'doc-1',
          deletedAt: null,
          adoption: {
            status: { notIn: ['REQUESTED', 'PENDING'] },
            OR: [
              { escrowId: null },
              { escrow: { status: { not: 'DISPUTED' } } },
            ],
          },
        },
        data: {
          deletedAt: expect.any(Date) as unknown,
          deletedById: 'adopter',
        },
      });
      expect(events.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'DOCUMENT_DELETED' }),
      );
    });

    it('reports the dispute if one opened between the check and the write', async () => {
      prisma.document.findFirst
        .mockResolvedValueOnce({
          adoptionId: 'adoption-1',
          adoption: { status: 'COMPLETED', escrow: null },
        })
        .mockResolvedValueOnce({
          adoption: { status: 'COMPLETED', escrow: { status: 'DISPUTED' } },
        });
      prisma.document.updateMany.mockResolvedValue({ count: 0 });

      const error = await service
        .softDelete('doc-1', 'adopter')
        .catch((e: unknown) => e);
      expect(conflictCode(error)).toBe('DOCUMENT_UNDER_DISPUTE');
      expect(events.logEvent).not.toHaveBeenCalled();
    });

    it('returns 404 for a document that is already deleted', async () => {
      prisma.document.findFirst.mockResolvedValue(null);
      await expect(
        service.softDelete('doc-1', 'adopter'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('review', () => {
    it('credits the uploader, not the admin, when verifying', async () => {
      prisma.document.findFirst.mockResolvedValue({
        adoptionId: 'adoption-1',
        uploadedById: 'adopter',
        verificationStatus: 'PENDING',
      });

      await service.verifyDocument('doc-1', 'admin-1');

      expect(prisma.document.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            verificationStatus: 'VERIFIED',
            verifiedById: 'admin-1',
          }) as unknown,
        }),
      );
      expect(events.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'DOCUMENT_VERIFIED',
          payload: expect.objectContaining({
            subjectId: 'adopter',
          }) as unknown,
        }),
      );
    });

    it('records the rejection reason and logs DOCUMENT_REJECTED', async () => {
      prisma.document.findFirst.mockResolvedValue({
        adoptionId: 'adoption-1',
        uploadedById: 'adopter',
        verificationStatus: 'PENDING',
      });

      await service.rejectDocument('doc-1', 'admin-1', ' Blurry scan ');

      expect(prisma.document.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            verificationStatus: 'REJECTED',
            verificationReason: 'Blurry scan',
          }) as unknown,
        }),
      );
      expect(events.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'DOCUMENT_REJECTED' }),
      );
    });

    it('does not verify a document twice', async () => {
      prisma.document.findFirst.mockResolvedValue({
        adoptionId: 'adoption-1',
        uploadedById: 'adopter',
        verificationStatus: 'VERIFIED',
      });

      await expect(
        service.verifyDocument('doc-1', 'admin-1'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(events.logEvent).not.toHaveBeenCalled();
    });
  });
});
