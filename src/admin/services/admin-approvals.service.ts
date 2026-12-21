import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminApprovalsQueryDto, AdminApprovalType, AdminApprovalStatus } from '../dto/admin-approvals-query.dto';
import { PaginatedResponseDto, PaginationMetaDto } from '../../common/dto/paginated-response.dto';

@Injectable()
export class AdminApprovalsService {
  constructor(private readonly prisma: PrismaService) {}

  async getApprovals(query: AdminApprovalsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: any = {};
    if (query.status) {
      where.status = query.status;
    } else {
      where.status = 'PENDING';
    }

    if (query.assignee) {
      where.assignee = query.assignee;
    }

    if (query.olderThanDays !== undefined) {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - query.olderThanDays);
      where.createdAt = { lte: cutoffDate };
    }

    const [adoptions, total] = await Promise.all([
      this.prisma.adoption.findMany({
        where,
        include: {
          adopter: true,
          pet: true,
        },
        skip,
        take: limit,
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.adoption.count({ where }),
    ]);

    const items = adoptions.map((item) => {
      const accountAgeDays = Math.floor(
        (Date.now() - new Date(item.adopter.createdAt).getTime()) / (1000 * 60 * 60 * 24),
      );
      const riskFlags = {
        lowTrust: (item.adopter as any).trustScore !== undefined && (item.adopter as any).trustScore < 50,
        missingDocuments: false,
        newAccount: accountAgeDays < 7,
      };

      const itemAgeDays = Math.floor(
        (Date.now() - new Date(item.createdAt).getTime()) / (1000 * 60 * 60 * 24),
      );

      return {
        id: item.id,
        type: 'ADOPTION',
        status: item.status,
        createdAt: item.createdAt,
        ageDays: itemAgeDays,
        assignee: (item as any).assignee ?? null,
        riskFlags,
        subject: {
          id: item.adopter.id,
          email: item.adopter.email,
          firstName: item.adopter.firstName,
          lastName: item.adopter.lastName,
        },
        pet: item.pet,
      };
    });

    return new PaginatedResponseDto(items, new PaginationMetaDto(page, limit, total));
  }

  async getCounts() {
    const pendingCount = await this.prisma.adoption.count({
      where: { status: 'PENDING' },
    });
    const reviewingCount = await this.prisma.adoption.count({
      where: { status: 'REVIEWING' as any },
    });
    const totalCount = await this.prisma.adoption.count();

    return {
      pending: pendingCount,
      reviewing: reviewingCount,
      total: totalCount,
    };
  }
}
