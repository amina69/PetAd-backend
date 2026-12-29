import { Test, TestingModule } from '@nestjs/testing';
import { DisputesService } from './disputes.service';
import { PrismaService } from '../prisma/prisma.service';
import { ForbiddenException, ConflictException, NotFoundException } from '@nestjs/common';

describe('DisputesService', () => {
  let service: DisputesService;
  let prisma: { dispute: { findUnique: jest.Mock }, disputeComment: { findMany: jest.Mock, count: jest.Mock, create: jest.Mock } };

  beforeEach(async () => {
    prisma = {
      dispute: {
        findUnique: jest.fn(),
      },
      disputeComment: {
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DisputesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<DisputesService>(DisputesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getDisputeWithComments', () => {
    it('hides internal notes for non-admins', async () => {
      prisma.dispute.findUnique.mockResolvedValue({
        id: 'disp-1',
        initiatorId: 'user-1',
        respondentId: 'user-2',
        status: 'OPEN',
      });
      prisma.disputeComment.findMany.mockResolvedValue([{ id: 'c-1', internal: false }]);
      prisma.disputeComment.count.mockResolvedValue(1);

      const result = await service.getDisputeWithComments('disp-1', 'user-1', 'USER', { page: 1, limit: 100 });
      expect(prisma.disputeComment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { disputeId: 'disp-1', internal: false },
        }),
      );
      expect(result.comments.length).toBe(1);
    });
  });

  describe('postComment', () => {
    it('returns 409 conflict when posting on a resolved dispute', async () => {
      prisma.dispute.findUnique.mockResolvedValue({
        id: 'disp-1',
        initiatorId: 'user-1',
        status: 'RESOLVED',
      });

      await expect(
        service.postComment('disp-1', 'user-1', 'USER', { body: 'hello' }),
      ).rejects.toThrow(ConflictException);
    });
  });
});
