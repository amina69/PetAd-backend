import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  SheltersService,
  normaliseRegistrationNumber,
} from './shelters.service';

const dto = {
  orgName: '  Happy Paws  ',
  registrationNumber: 'rc  123',
  address: '12 Shelter Road',
  phone: '+2348012345678',
};

function errorCode(error: unknown): string | undefined {
  return ((error as ConflictException).getResponse() as { code?: string }).code;
}

describe('SheltersService', () => {
  const profile = {
    id: 'sp-1',
    userId: 'user-1',
    orgName: 'Happy Paws',
    registrationNumber: 'RC 123',
    address: '12 Shelter Road',
    phone: '+2348012345678',
    verificationStatus: 'PENDING',
    verifiedAt: null,
    rejectedAt: null,
    rejectionReason: null,
    reviewedById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  let prisma: {
    shelterProfile: Record<string, jest.Mock>;
    user: Record<string, jest.Mock>;
    $transaction: jest.Mock;
  };
  let events: { logEvent: jest.Mock };
  let notifications: { enqueueSendTransactionalEmail: jest.Mock };
  let service: SheltersService;

  beforeEach(() => {
    prisma = {
      shelterProfile: {
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn().mockResolvedValue(profile),
        create: jest.fn().mockResolvedValue(profile),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      user: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue({
          email: 'shelter@example.com',
          status: 'ACTIVE',
        }),
      },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(prisma),
    );
    events = { logEvent: jest.fn().mockResolvedValue({}) };
    notifications = {
      enqueueSendTransactionalEmail: jest.fn().mockResolvedValue({}),
    };
    service = new SheltersService(
      prisma as never,
      events as never,
      notifications as never,
    );
  });

  it('normalises registration numbers', () => {
    expect(normaliseRegistrationNumber('  rc-12   34 ')).toBe('RC-12 34');
  });

  describe('apply', () => {
    it('creates a pending application and logs SHELTER_APPLIED', async () => {
      await service.apply('user-1', dto);

      expect(prisma.shelterProfile.create).toHaveBeenCalledWith({
        data: {
          orgName: 'Happy Paws',
          registrationNumber: 'RC 123',
          address: '12 Shelter Road',
          phone: '+2348012345678',
          userId: 'user-1',
        },
      });
      expect(events.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'SHELTER_APPLIED',
          entityId: 'user-1',
          payload: { shelterProfileId: 'sp-1', subjectId: 'user-1' },
        }),
      );
    });

    it.each([
      ['PENDING', 'SHELTER_APPLICATION_PENDING'],
      ['VERIFIED', 'SHELTER_ALREADY_VERIFIED'],
    ])('refuses a new application while one is %s', async (status, code) => {
      prisma.shelterProfile.findUnique.mockResolvedValue({
        id: 'sp-1',
        verificationStatus: status,
      });

      const error = await service.apply('user-1', dto).catch((e) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect(errorCode(error)).toBe(code);
      expect(prisma.shelterProfile.create).not.toHaveBeenCalled();
    });

    it('resets a rejected application to pending on resubmission', async () => {
      prisma.shelterProfile.findUnique.mockResolvedValue({
        id: 'sp-1',
        verificationStatus: 'REJECTED',
      });

      await service.apply('user-1', dto);

      expect(prisma.shelterProfile.updateMany).toHaveBeenCalledWith({
        where: { id: 'sp-1', verificationStatus: 'REJECTED' },
        data: expect.objectContaining({
          verificationStatus: 'PENDING',
          rejectionReason: null,
          rejectedAt: null,
          reviewedById: null,
        }) as unknown,
      });
    });

    it('maps a registration number clash to SHELTER_REGISTRATION_NUMBER_TAKEN', async () => {
      prisma.shelterProfile.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      const error = await service.apply('user-1', dto).catch((e) => e);
      expect(errorCode(error)).toBe('SHELTER_REGISTRATION_NUMBER_TAKEN');
    });

    it('maps a concurrent duplicate application to SHELTER_APPLICATION_PENDING', async () => {
      prisma.shelterProfile.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ verificationStatus: 'PENDING' });
      prisma.shelterProfile.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      const error = await service.apply('user-1', dto).catch((e) => e);
      expect(errorCode(error)).toBe('SHELTER_APPLICATION_PENDING');
    });
  });

  describe('verify', () => {
    it('verifies, promotes a USER applicant, logs SHELTER_VERIFIED and notifies', async () => {
      prisma.shelterProfile.findUniqueOrThrow.mockResolvedValue({
        ...profile,
        verificationStatus: 'VERIFIED',
      });

      await service.verify('sp-1', 'admin-1');

      expect(prisma.shelterProfile.updateMany).toHaveBeenCalledWith({
        where: { id: 'sp-1', verificationStatus: 'PENDING' },
        data: expect.objectContaining({
          verificationStatus: 'VERIFIED',
          reviewedById: 'admin-1',
        }) as unknown,
      });
      expect(prisma.user.updateMany).toHaveBeenCalledWith({
        where: { id: 'user-1', role: 'USER' },
        data: { role: 'SHELTER' },
      });
      expect(events.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'SHELTER_VERIFIED',
          actorId: 'admin-1',
          entityId: 'user-1',
        }),
      );
      expect(notifications.enqueueSendTransactionalEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          dto: expect.objectContaining({
            to: 'shelter@example.com',
          }) as unknown,
        }),
      );
    });

    it('keeps the decision when the notification queue is down', async () => {
      notifications.enqueueSendTransactionalEmail.mockRejectedValue(
        new Error('redis down'),
      );

      await expect(service.verify('sp-1', 'admin-1')).resolves.toBeDefined();
    });

    it('refuses to review an application that is not pending', async () => {
      prisma.shelterProfile.updateMany.mockResolvedValue({ count: 0 });
      prisma.shelterProfile.findUnique.mockResolvedValue({
        verificationStatus: 'VERIFIED',
      });

      const error = await service.verify('sp-1', 'admin-1').catch((e) => e);
      expect(errorCode(error)).toBe('SHELTER_APPLICATION_NOT_PENDING');
      expect(events.logEvent).not.toHaveBeenCalled();
    });

    it('returns 404 for an unknown application', async () => {
      prisma.shelterProfile.updateMany.mockResolvedValue({ count: 0 });
      prisma.shelterProfile.findUnique.mockResolvedValue(null);

      await expect(service.verify('missing', 'admin-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('reject', () => {
    it('rejects with a reason and logs SHELTER_REJECTED without touching the role', async () => {
      prisma.shelterProfile.findUniqueOrThrow.mockResolvedValue({
        ...profile,
        verificationStatus: 'REJECTED',
        rejectionReason: 'Mismatch',
      });

      await service.reject('sp-1', 'admin-1', '  Mismatch ');

      expect(prisma.shelterProfile.updateMany).toHaveBeenCalledWith({
        where: { id: 'sp-1', verificationStatus: 'PENDING' },
        data: expect.objectContaining({
          verificationStatus: 'REJECTED',
          rejectionReason: 'Mismatch',
        }) as unknown,
      });
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
      expect(events.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'SHELTER_REJECTED' }),
      );
    });
  });
});
