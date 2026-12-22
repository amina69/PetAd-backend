import { Injectable, NotFoundException, ForbiddenException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateDisputeCommentDto } from './dto/create-dispute-comment.dto';
import { ListDisputeCommentsDto } from './dto/list-dispute-comments.dto';

@Injectable()
export class DisputesService {
  constructor(private readonly prisma: PrismaService) {}

  private isAdmin(role: string): boolean {
    return ['ADMIN', 'SUPER_ADMIN', 'SUPPORT'].includes(role);
  }

  async getDisputeWithComments(
    id: string,
    userId: string,
    userRole: string,
    query: ListDisputeCommentsDto,
  ) {
    const dispute = await (this.prisma as any).dispute.findUnique({
      where: { id },
    });

    if (!dispute) {
      throw new NotFoundException('Dispute not found');
    }

    const admin = this.isAdmin(userRole);
    if (!admin && dispute.userId !== userId && dispute.respondentId !== userId && dispute.initiatorId !== userId) {
      throw new ForbiddenException('Access denied to this dispute');
    }

    const page = query.page && query.page > 0 ? query.page : 1;
    const limit = query.limit && query.limit > 0 ? query.limit : 50;
    const skip = (page - 1) * limit;

    const whereComment: any = { disputeId: id };
    if (!admin) {
      whereComment.internal = false;
    }

    const [comments, total] = await Promise.all([
      (this.prisma as any).disputeComment.findMany({
        where: whereComment,
        orderBy: { createdAt: 'asc' },
        skip,
        take: limit,
      }),
      (this.prisma as any).disputeComment.count({ where: whereComment }),
    ]);

    return {
      ...dispute,
      comments,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async postComment(
    id: string,
    userId: string,
    userRole: string,
    dto: CreateDisputeCommentDto,
  ) {
    const dispute = await (this.prisma as any).dispute.findUnique({
      where: { id },
    });

    if (!dispute) {
      throw new NotFoundException('Dispute not found');
    }

    const admin = this.isAdmin(userRole);
    if (!admin && dispute.userId !== userId && dispute.respondentId !== userId && dispute.initiatorId !== userId) {
      throw new ForbiddenException('Access denied to this dispute');
    }

    if (dispute.status === 'RESOLVED' || dispute.status === 'CLOSED') {
      throw new ConflictException('Cannot post comments on a resolved or closed dispute');
    }

    const isInternal = admin && dto.internal === true;
    const trimmedBody = dto.body ? dto.body.trim() : '';

    const comment = await (this.prisma as any).disputeComment.create({
      data: {
        disputeId: id,
        userId,
        role: userRole,
        body: trimmedBody,
        internal: isInternal,
      },
    });

    return comment;
  }
}
