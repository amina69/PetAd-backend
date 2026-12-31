import { Test, TestingModule } from '@nestjs/testing';
import { AdminQueuesService } from './admin-queues.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ConflictException, NotFoundException } from '@nestjs/common';

describe('AdminQueuesService', () => {
  let service: AdminQueuesService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      adoption: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'adopt-1',
            status: 'PENDING',
            createdAt: new Date(),
            updatedAt: new Date(),
            assigneeId: null,
            claimedAt: null,
            claimExpiresAt: null,
          },
        ]),
        count: jest.fn().mockResolvedValue(1),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      user: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminQueuesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<AdminQueuesService>(AdminQueuesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getQueue', () => {
    it('returns queue items for approvals', async () => {
      const result = await service.getQueue('approvals', {});
      expect(result.data.length).toBe(1);
      expect(result.data[0].id).toBe('adopt-1');
    });

    it('throws NotFoundException for unknown queue type', async () => {
      await expect(service.getQueue('unknown', {})).rejects.toThrow(NotFoundException);
    });
  });

  describe('claimItem', () => {
    it('prevents two admins from claiming the same item simultaneously', async () => {
      prisma.adoption.findUnique.mockResolvedValueOnce({
        id: 'adopt-1',
        assigneeId: 'admin-1',
        claimExpiresAt: new Date(Date.now() + 100000),
      });

      await expect(
        service.claimItem('approvals', 'adopt-1', 'admin-2', 30),
      ).rejects.toThrow(ConflictException);
    });

    it('allows claiming when item is unclaimed or expired', async () => {
      const future = new Date(Date.now() - 1000);
      prisma.adoption.findUnique.mockResolvedValueOnce({
        id: 'adopt-1',
        assigneeId: 'admin-1',
        claimExpiresAt: future,
      });
      prisma.adoption.update.mockResolvedValueOnce({
        id: 'adopt-1',
        status: 'PENDING',
        createdAt: new Date(),
        updatedAt: new Date(),
        assigneeId: 'admin-2',
        claimedAt: new Date(),
        claimExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
      });

      const result = await service.claimItem('approvals', 'adopt-1', 'admin-2', 30);
      expect(result.assigneeId).toBe('admin-2');
    });
  });
});
