import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminQueuesQueryDto } from '../dto/admin-queues-query.dto';

export interface QueueItemResult {
  id: string;
  type: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  assigneeId: string | null;
  claimedAt: Date | null;
  claimExpiresAt: Date | null;
  slaAgeDays: number;
  priority?: string;
  details: any;
}

@Injectable()
export class AdminQueuesService {
  constructor(private readonly prisma: PrismaService) {}

  private calculateSlaAge(createdAt: Date): number {
    const diffMs = Date.now() - new Date(createdAt).getTime();
    return Math.floor(diffMs / (1000 * 60 * 60 * 24));
  }

  private async releaseExpiredClaims(queueType: string) {
    const now = new Date();
    if (queueType === 'approvals') {
      await this.prisma.adoption.updateMany({
        where: {
          claimExpiresAt: { not: null, lt: now },
        },
        data: {
          assigneeId: null,
          claimedAt: null,
          claimExpiresAt: null,
        },
      });
    } else if (queueType === 'disputes') {
      await this.prisma.dispute?.updateMany?.({
        where: {
          claimExpiresAt: { not: null, lt: now },
        },
        data: {
          assigneeId: null,
          claimedAt: null,
          claimExpiresAt: null,
        },
      });
    } else if (queueType === 'documents') {
      await this.prisma.document?.updateMany?.({
        where: {
          claimExpiresAt: { not: null, lt: now },
        },
        data: {
          assigneeId: null,
          claimedAt: null,
          claimExpiresAt: null,
        },
      });
    }
  }

  async getQueue(queueType: string, query: AdminQueuesQueryDto): Promise<{ data: QueueItemResult[]; total: number; page: number; limit: number }> {
    await this.releaseExpiredClaims(queueType);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    let rawItems: any[] = [];
    let total = 0;

    const olderDate = query.olderThanDays !== undefined
      ? new Date(Date.now() - query.olderThanDays * 24 * 60 * 60 * 1000)
      : undefined;

    if (queueType === 'approvals') {
      const where: any = {
        status: 'PENDING',
        ...(query.assignee && { assigneeId: query.assignee }),
        ...(olderDate && { createdAt: { lte: olderDate } }),
      };
      [rawItems, total] = await Promise.all([
        this.prisma.adoption.findMany({
          where,
          skip,
          take: limit,
          orderBy: { createdAt: 'asc' },
          include: { pet: true, adopter: true },
        }),
        this.prisma.adoption.count({ where }),
      ]);
    } else if (queueType === 'disputes') {
      const where: any = {
        status: 'OPEN',
        ...(query.assignee && { assigneeId: query.assignee }),
        ...(olderDate && { createdAt: { lte: olderDate } }),
        ...(query.priority && { priority: query.priority }),
      };
      if (this.prisma.dispute) {
        [rawItems, total] = await Promise.all([
          this.prisma.dispute.findMany({
            where,
            skip,
            take: limit,
            orderBy: { createdAt: 'asc' },
          }),
          this.prisma.dispute.count({ where }),
        ]);
      }
    } else if (queueType === 'documents') {
      const where: any = {
        status: 'PENDING',
        ...(query.assignee && { assigneeId: query.assignee }),
        ...(olderDate && { createdAt: { lte: olderDate } }),
      };
      if (this.prisma.document) {
        [rawItems, total] = await Promise.all([
          this.prisma.document.findMany({
            where,
            skip,
            take: limit,
            orderBy: { createdAt: 'asc' },
          }),
          this.prisma.document.count({ where }),
        ]);
      }
    } else if (queueType === 'shelters') {
      const where: any = {
        role: 'SHELTER',
        ...(query.assignee && { assigneeId: query.assignee }),
        ...(olderDate && { createdAt: { lte: olderDate } }),
      };
      [rawItems, total] = await Promise.all([
        this.prisma.user.findMany({
          where,
          skip,
          take: limit,
          orderBy: { createdAt: 'asc' },
        }),
        this.prisma.user.count({ where }),
      ]);
    } else if (queueType === 'reports' && this.prisma.report) {
      const where: any = {
        status: 'PENDING',
        ...(query.assignee && { assigneeId: query.assignee }),
        ...(olderDate && { createdAt: { lte: olderDate } }),
      };
      if (this.prisma.report) {
        [rawItems, total] = await Promise.all([
          this.prisma.report.findMany({
            where,
            skip,
            take: limit,
            orderBy: { createdAt: 'asc' },
          }),
          this.prisma.report.count({ where }),
        ]);
      }
    } else {
      throw new NotFoundException(`Unknown queue type: ${queueType}`);
    }

    const data: QueueItemResult[] = rawItems.map((item) => ({
      id: item.id,
      type: queueType,
      status: item.status ?? item.role ?? 'PENDING',
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      assigneeId: item.assigneeId ?? null,
      claimedAt: item.claimedAt ?? null,
      claimExpiresAt: item.claimExpiresAt ?? null,
      slaAgeDays: this.calculateSlaAge(item.createdAt),
      priority: item.priority,
      details: item,
    }));

    return { data, total, page, limit };
  }

  async claimItem(queueType: string, id: string, adminId: string, expiresInMinutes: number = 30): Promise<QueueItemResult> {
    await this.releaseExpiredClaims(queueType);
    const expiresAt = new Date(Date.now() + expiresInMinutes * 60 * 1000);

    if (queueType === 'approvals') {
      const item = await this.prisma.adoption.findUnique({ where: { id } });
      if (!item) throw new NotFoundException('Item not found');
      if (item.assigneeId && item.assigneeId !== adminId && item.claimExpiresAt && item.claimExpiresAt > new Date()) {
        throw new ConflictException('Item is already claimed by another admin');
      }
      const updated = await this.prisma.adoption.update({
        where: { id },
        data: {
          assigneeId: adminId,
          claimedAt: new Date(),
          claimExpiresAt: expiresAt,
        },
        include: { pet: true, adopter: true },
      });
      return {
        id: updated.id,
        type: queueType,
        status: updated.status,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        assigneeId: updated.assigneeId,
        claimedAt: updated.claimedAt,
        claimExpiresAt: updated.claimExpiresAt,
        slaAgeDays: this.calculateSlaAge(updated.createdAt),
        details: updated,
      };
    } else if (queueType === 'disputes' && this.prisma.dispute) {
      const item = await this.prisma.dispute.findUnique({ where: { id } });
      if (!item) throw new NotFoundException('Item not found');
      if (item.assigneeId && item.assigneeId !== adminId && item.claimExpiresAt && item.claimExpiresAt > new Date()) {
        throw new ConflictException('Item is already claimed by another admin');
      }
      const updated = await this.prisma.dispute.update({
        where: { id },
        data: {
          assigneeId: adminId,
          claimedAt: new Date(),
          claimExpiresAt: expiresAt,
        },
      });
      return {
        id: updated.id,
        type: queueType,
        status: updated.status,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        assigneeId: updated.assigneeId,
        claimedAt: updated.claimedAt,
        claimExpiresAt: updated.claimExpiresAt,
        slaAgeDays: this.calculateSlaAge(updated.createdAt),
        details: updated,
      };
    } else if (queueType === 'documents' && this.prisma.document) {
      const item = await this.prisma.document.findUnique({ where: { id } });
      if (!item) throw new NotFoundException('Item not found');
      if (item.assigneeId && item.assigneeId !== adminId && item.claimExpiresAt && item.claimExpiresAt > new Date()) {
        throw new ConflictException('Item is already claimed by another admin');
      }
      const updated = await this.prisma.document.update({
        where: { id },
        data: {
          assigneeId: adminId,
          claimedAt: new Date(),
          claimExpiresAt: expiresAt,
        },
      });
      return {
        id: updated.id,
        type: queueType,
        status: updated.status,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        assigneeId: updated.assigneeId,
        claimedAt: updated.claimedAt,
        claimExpiresAt: updated.claimExpiresAt,
        slaAgeDays: this.calculateSlaAge(updated.createdAt),
        details: updated,
      };
    } else if (queueType === 'shelters') {
      const item = await this.prisma.user.findUnique({ where: { id } });
      if (!item) throw new NotFoundException('Item not found');
      if (item.assigneeId && item.assigneeId !== adminId && item.claimExpiresAt && item.claimExpiresAt > new Date()) {
        throw new ConflictException('Item is already claimed by another admin');
      }
      const updated = await this.prisma.user.update({
        where: { id },
        data: {
          assigneeId: adminId,
          claimedAt: new Date(),
          claimExpiresAt: expiresAt,
        },
      });
      return {
        id: updated.id,
        type: queueType,
        status: updated.role,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        assigneeId: updated.assigneeId,
        claimedAt: updated.claimedAt,
        claimExpiresAt: updated.claimExpiresAt,
        slaAgeDays: this.calculateSlaAge(updated.createdAt),
        details: updated,
      };
    } else if (queueType === 'reports' && this.prisma.report) {
      const item = await this.prisma.report.findUnique({ where: { id } });
      if (!item) throw new NotFoundException('Item not found');
      if (item.assigneeId && item.assigneeId !== adminId && item.claimExpiresAt && item.claimExpiresAt > new Date()) {
        throw new ConflictException('Item is already claimed by another admin');
      }
      const updated = await this.prisma.report.update({
        where: { id },
        data: {
          assigneeId: adminId,
          claimedAt: new Date(),
          claimExpiresAt: expiresAt,
        },
      });
      return {
        id: updated.id,
        type: queueType,
        status: updated.status,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        assigneeId: updated.assigneeId,
        claimedAt: updated.claimedAt,
        claimExpiresAt: updated.claimExpiresAt,
        slaAgeDays: this.calculateSlaAge(updated.createdAt),
        details: updated,
      };
    }
    throw new NotFoundException(`Unknown queue type: ${queueType}`);
  }

  async unclaimItem(queueType: string, id: string, adminId: string): Promise<QueueItemResult> {
    if (queueType === 'approvals') {
      const item = await this.prisma.adoption.findUnique({ where: { id } });
      if (!item) throw new NotFoundException('Item not found');
      const updated = await this.prisma.adoption.update({
        where: { id },
        data: {
          assigneeId: null,
          claimedAt: null,
          claimExpiresAt: null,
        },
        include: { pet: true, adopter: true },
      });
      return {
        id: updated.id,
        type: queueType,
        status: updated.status,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        assigneeId: updated.assigneeId,
        claimedAt: updated.claimedAt,
        claimExpiresAt: updated.claimExpiresAt,
        slaAgeDays: this.calculateSlaAge(updated.createdAt),
        details: updated,
      };
    } else if (queueType === 'disputes' && this.prisma.dispute) {
      const item = await this.prisma.dispute.findUnique({ where: { id } });
      if (!item) throw new NotFoundException('Item not found');
      const updated = await this.prisma.dispute.update({
        where: { id },
        data: {
          assigneeId: null,
          claimedAt: null,
          claimExpiresAt: null,
        },
      });
      return {
        id: updated.id,
        type: queueType,
        status: updated.status,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        assigneeId: updated.assigneeId,
        claimedAt: updated.claimedAt,
        claimExpiresAt: updated.claimExpiresAt,
        slaAgeDays: this.calculateSlaAge(updated.createdAt),
        details: updated,
      };
    } else if (queueType === 'documents' && this.prisma.document) {
      const item = await this.prisma.document.findUnique({ where: { id } });
      if (!item) throw new NotFoundException('Item not found');
      const updated = await this.prisma.document.update({
        where: { id },
        data: {
          assigneeId: null,
          claimedAt: null,
          claimExpiresAt: null,
        },
      });
      return {
        id: updated.id,
        type: queueType,
        status: updated.status,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        assigneeId: updated.assigneeId,
        claimedAt: updated.claimedAt,
        claimExpiresAt: updated.claimExpiresAt,
        slaAgeDays: this.calculateSlaAge(updated.createdAt),
        details: updated,
      };
    } else if (queueType === 'shelters') {
      const item = await this.prisma.user.findUnique({ where: { id } });
      if (!item) throw new NotFoundException('Item not found');
      const updated = await this.prisma.user.update({
        where: { id },
        data: {
          assigneeId: null,
          claimedAt: null,
          claimExpiresAt: null,
        },
      });
      return {
        id: updated.id,
        type: queueType,
        status: updated.role,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        assigneeId: updated.assigneeId,
        claimedAt: updated.claimedAt,
        claimExpiresAt: updated.claimExpiresAt,
        slaAgeDays: this.calculateSlaAge(updated.createdAt),
        details: updated,
      };
    } else if (queueType === 'reports' && this.prisma.report) {
      const item = await this.prisma.report.findUnique({ where: { id } });
      if (!item) throw new NotFoundException('Item not found');
      const updated = await this.prisma.report.update({
        where: { id },
        data: {
          assigneeId: null,
          claimedAt: null,
          claimExpiresAt: null,
        },
      });
      return {
        id: updated.id,
        type: queueType,
        status: updated.status,
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
        assigneeId: updated.assigneeId,
        claimedAt: updated.claimedAt,
        claimExpiresAt: updated.claimExpiresAt,
        slaAgeDays: this.calculateSlaAge(updated.createdAt),
        details: updated,
      };
    }
    throw new NotFoundException(`Unknown queue type: ${queueType}`);
  }
}
