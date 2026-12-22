import { Injectable, NotFoundException, ForbiddenException, ConflictException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateDisputeCommentDto } from './dto/create-dispute-comment.dto';
import { ListDisputeCommentsDto } from './dto/list-dispute-comments.dto';

@Injectable()
export class DisputesService {
  constructor(private readonly prisma: PrismaService) {}

  async getDisputeWithComments(
    disputeId: string,
    userId: string,
    userRole: string,
    query: ListDisputeCommentsDto,
  ) {
    const dispute = await this.prisma.dispute.findUnique({
      where: { id: disputeId },
      include: {
        pet: true,
        initiator: true,
        respondent: true,
      },
    });

    if (!dispute) {
      throw new NotFoundException('Dispute not found');
    }

    const isAdmin = userRole === 'ADMIN' || userRole === 'SUPER_ADMIN';
    const isParty = dispute.initiatorId === userId || dispute.respondentId === userId || dispute.assignedAdminId === userId;

    if (!isAdmin && !isParty) {
      throw new ForbiddenException('Access denied to this dispute');
    }

    const page = query.page || 1;
    const limit = query.limit || 100;
    const skip = (page - 1) * limit;

    const whereComment: any = { disputeId };
    if (!isAdmin) {
      whereComment.internal = false;
    }

    const [comments, total] = await Promise.all([
      this.prisma.disputeComment.findMany({
        where: whereComment,
        orderBy: { createdAt: 'asc' },
        skip,
        take: limit,
      }),
      this.prisma.disputeComment.count({ where: whereComment }),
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
    disputeId: string,
    userId: string,
    userRole: string,
    dto: CreateDisputeCommentDto,
  ) {
    const dispute = await this.prisma.dispute.findUnique({
      where: { id: disputeId },
    });

    if (!dispute) {
      throw new NotFoundException('Dispute not found');
    }

    const isAdmin = userRole === 'ADMIN' || userRole === 'SUPER_ADMIN';
    const isParty = dispute.initiatorId === userId || dispute.respondentId === userId || dispute.assignedAdminId === userId;

    if (!isAdmin && !isParty) {
      throw new ForbiddenException('Access denied to this dispute');
    }

    const resolvedStatuses = ['RESOLVED', 'CLOSED', 'REJECTED'];
    if (resolvedStatuses.includes(dispute.status)) {
      throw new ConflictException('Cannot comment on a closed or resolved dispute');
    }

    const isInternal = dto.internal === true;
    if (isInternal && !isAdmin) {
      throw new ForbiddenException('Only admins can post internal notes');
    }

    if (/<[a-z][\s\S]*>/i.test(dto.body)) {
      throw new BadRequestException('Plain text only; HTML tags are not allowed');
    }

    const comment = await this.prisma.disputeComment.create({
      data: {
        disputeId,
        authorId: userId,
        body: dto.body,
        internal: isInternal,
      },
    });

    return comment;
  }
}
