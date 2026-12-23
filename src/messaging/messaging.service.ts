import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  DocumentVerificationStatus,
  Prisma,
  ReportStatus,
  ReportTargetType,
} from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { CreateConversationDto } from './dto/create-conversation.dto';
import { ListMessagesQueryDto } from './dto/list-messages.dto';
import { SendMessageDto } from './dto/send-message.dto';
import { MarkReadDto } from './dto/mark-read.dto';
import { ReportConversationDto } from './dto/report-conversation.dto';
import { MessagingGateway } from './messaging.gateway';

export const MAX_MESSAGE_BODY_LENGTH = 2000;
export const MAX_MESSAGE_ATTACHMENTS = 3;
export const MAX_REPORT_EVIDENCE_MESSAGES = 50;

const userSummarySelect = {
  id: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
} as const;

const conversationInclude = {
  pet: {
    select: {
      id: true,
      name: true,
      species: true,
      imageUrl: true,
      currentOwnerId: true,
    },
  },
  participantOne: { select: userSummarySelect },
  participantTwo: { select: userSummarySelect },
  participants: {
    select: {
      userId: true,
      lastReadAt: true,
      lastReadMessageId: true,
    },
  },
} satisfies Prisma.ConversationInclude;

const messageInclude = {
  attachments: {
    include: {
      document: {
        select: {
          id: true,
          fileName: true,
          mimeType: true,
          size: true,
          kind: true,
          status: true,
        },
      },
    },
  },
} satisfies Prisma.MessageInclude;

type ConversationWithRelations = Prisma.ConversationGetPayload<{
  include: typeof conversationInclude;
}>;

type MessageWithAttachments = Prisma.MessageGetPayload<{
  include: typeof messageInclude;
}>;

@Injectable()
export class MessagingService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly gateway?: MessagingGateway,
  ) {}

  /**
   * Creates or returns the single conversation for (pet, participant pair).
   * Participant ids are stored sorted, so repeating the request returns the
   * same id and a create race resolves to the existing row.
   */
  async createConversation(userId: string, dto: CreateConversationDto) {
    const otherId = await this.resolveOtherParticipant(dto);
    if (otherId === userId) {
      throw new BadRequestException(
        'Cannot create a conversation with yourself',
      );
    }

    const pet = await this.prisma.pet.findUnique({
      where: { id: dto.petId },
      select: { id: true },
    });
    if (!pet) {
      throw new NotFoundException('Pet not found');
    }

    const otherUser = await this.prisma.user.findUnique({
      where: { id: otherId },
      select: { id: true, status: true, deletedAt: true },
    });
    if (!otherUser || otherUser.status === 'DELETED' || otherUser.deletedAt) {
      throw new NotFoundException('User not found');
    }

    const [participantOneId, participantTwoId] = [userId, otherId].sort();
    const key = {
      petId_participantOneId_participantTwoId: {
        petId: dto.petId,
        participantOneId,
        participantTwoId,
      },
    };

    const existing = await this.prisma.conversation.findUnique({
      where: key,
      include: conversationInclude,
    });
    if (existing) {
      return this.toConversationView(existing, userId);
    }

    try {
      const created = await this.prisma.conversation.create({
        data: {
          petId: dto.petId,
          participantOneId,
          participantTwoId,
          participants: {
            create: [{ userId: participantOneId }, { userId: participantTwoId }],
          },
        },
        include: conversationInclude,
      });
      return this.toConversationView(created, userId);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const raced = await this.prisma.conversation.findUnique({
          where: key,
          include: conversationInclude,
        });
        if (raced) {
          return this.toConversationView(raced, userId);
        }
      }
      throw error;
    }
  }

  async listConversations(userId: string) {
    const conversations = await this.prisma.conversation.findMany({
      where: {
        OR: [{ participantOneId: userId }, { participantTwoId: userId }],
      },
      include: conversationInclude,
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
    });

    return Promise.all(
      conversations.map((conversation) =>
        this.toConversationView(conversation, userId),
      ),
    );
  }

  async getConversation(userId: string, conversationId: string) {
    const conversation = await this.ensureParticipant(userId, conversationId);
    const full = await this.prisma.conversation.findUnique({
      where: { id: conversation.id },
      include: conversationInclude,
    });
    if (!full) {
      throw new NotFoundException('Conversation not found');
    }
    return this.toConversationView(full, userId);
  }

  async listMessages(
    userId: string,
    conversationId: string,
    query: ListMessagesQueryDto = {},
  ) {
    await this.ensureParticipant(userId, conversationId);

    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const cursor = query.cursor ?? query.before;

    if (cursor) {
      const cursorMessage = await this.prisma.message.findUnique({
        where: { id: cursor },
        select: { id: true, conversationId: true },
      });
      if (!cursorMessage || cursorMessage.conversationId !== conversationId) {
        throw new BadRequestException('Invalid cursor');
      }
    }

    const fetched = await this.prisma.message.findMany({
      where: { conversationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: messageInclude,
    });

    const hasMore = fetched.length > limit;
    const page = hasMore ? fetched.slice(0, limit) : fetched;
    const nextCursor =
      hasMore && page.length > 0 ? page[page.length - 1].id : null;

    return {
      messages: page.map((message) => this.serializeMessage(message)),
      nextCursor,
    };
  }

  /**
   * Sends a message. If either participant has blocked the other, the response
   * has the same shape as a successful send with `delivered: false`, so the
   * sender is never told they were blocked and the message is not stored.
   */
  async sendMessage(
    userId: string,
    conversationId: string,
    dto: SendMessageDto,
  ) {
    const conversation = await this.ensureParticipant(userId, conversationId);

    const body = dto.body;
    if (
      typeof body !== 'string' ||
      body.length < 1 ||
      body.length > MAX_MESSAGE_BODY_LENGTH
    ) {
      throw new BadRequestException(
        `Message body must be between 1 and ${MAX_MESSAGE_BODY_LENGTH} characters`,
      );
    }

    const attachmentIds = Array.from(
      new Set([...(dto.attachmentIds ?? []), ...(dto.attachments ?? [])]),
    );
    if (attachmentIds.length > MAX_MESSAGE_ATTACHMENTS) {
      throw new BadRequestException(
        `At most ${MAX_MESSAGE_ATTACHMENTS} attachments are allowed`,
      );
    }

    const otherId = this.otherParticipantId(conversation, userId);
    const blocked = await this.isBlockedBetween(userId, otherId);
    if (blocked) {
      return {
        id: crypto.randomUUID(),
        conversationId,
        senderId: userId,
        body,
        attachments: [],
        createdAt: new Date(),
        delivered: false,
      };
    }

    if (attachmentIds.length > 0) {
      const documents = await this.prisma.document.findMany({
        where: {
          id: { in: attachmentIds },
          uploadedById: userId,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (documents.length !== attachmentIds.length) {
        throw new BadRequestException(
          'One or more attachments are invalid or not owned by the sender',
        );
      }
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const message = await tx.message.create({
        data: {
          conversationId,
          senderId: userId,
          body,
          attachments:
            attachmentIds.length > 0
              ? {
                  create: attachmentIds.map((documentId) => ({ documentId })),
                }
              : undefined,
        },
        include: messageInclude,
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { updatedAt: new Date() },
      });
      return message;
    });

    this.gateway?.emitMessageNew(
      conversationId,
      [conversation.participantOneId, conversation.participantTwoId],
      this.serializeMessage(created),
    );

    return {
      ...this.serializeMessage(created),
      delivered: true,
    };
  }

  /** Advances the caller's read position and broadcasts a `message.read` receipt. */
  async markRead(
    userId: string,
    conversationId: string,
    dto: MarkReadDto = {},
  ) {
    const conversation = await this.ensureParticipant(userId, conversationId);

    const requestedId = dto.messageId ?? dto.lastReadMessageId ?? null;
    let messageId: string | null = null;

    if (requestedId) {
      const message = await this.prisma.message.findUnique({
        where: { id: requestedId },
        select: { id: true, conversationId: true },
      });
      if (!message || message.conversationId !== conversationId) {
        throw new NotFoundException('Message not found');
      }
      messageId = message.id;
    } else {
      const latest = await this.prisma.message.findFirst({
        where: { conversationId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      });
      messageId = latest?.id ?? null;
    }

    const readAt = new Date();
    await this.prisma.conversationParticipant.upsert({
      where: {
        conversationId_userId: { conversationId, userId },
      },
      update: { lastReadAt: readAt, lastReadMessageId: messageId },
      create: {
        conversationId,
        userId,
        lastReadAt: readAt,
        lastReadMessageId: messageId,
      },
    });

    const receipt = {
      conversationId,
      userId,
      messageId,
      readAt,
    };
    this.gateway?.emitMessageRead(
      conversationId,
      [conversation.participantOneId, conversation.participantTwoId],
      receipt,
    );

    return receipt;
  }

  /** Blocks a user in both directions. Idempotent; the blocked user is not notified. */
  async blockUser(userId: string, targetUserId: string) {
    if (userId === targetUserId) {
      throw new BadRequestException('You cannot block yourself');
    }

    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, status: true, deletedAt: true },
    });
    if (!target || target.status === 'DELETED' || target.deletedAt) {
      throw new NotFoundException('User not found');
    }

    const key = {
      blockerId_blockedId: {
        blockerId: userId,
        blockedId: targetUserId,
      },
    };

    const existing = await this.prisma.block.findUnique({ where: key });
    if (existing) return existing;

    try {
      return await this.prisma.block.create({
        data: { blockerId: userId, blockedId: targetUserId },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return this.prisma.block.findUniqueOrThrow({ where: key });
      }
      throw error;
    }
  }

  /**
   * Creates a moderation report with an immutable snapshot of the last N
   * messages as evidence. There is no update endpoint, and a database trigger
   * rejects any later change to the evidence column.
   */
  async reportConversation(
    userId: string,
    conversationId: string,
    dto: ReportConversationDto,
  ) {
    const conversation = await this.ensureParticipant(userId, conversationId);

    const messages = await this.prisma.message.findMany({
      where: { conversationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_REPORT_EVIDENCE_MESSAGES,
      include: messageInclude,
    });

    const capturedAt = new Date().toISOString();
    const evidence = {
      conversationId,
      petId: conversation.petId,
      participants: [
        conversation.participantOneId,
        conversation.participantTwoId,
      ],
      capturedAt,
      messageCount: messages.length,
      messages: messages.map((message) => ({
        id: message.id,
        senderId: message.senderId,
        body: message.body,
        createdAt: message.createdAt.toISOString(),
        attachments: message.attachments.map((attachment) => ({
          id: attachment.id,
          documentId: attachment.documentId,
          fileName: attachment.document?.fileName ?? null,
          mimeType: attachment.document?.mimeType ?? null,
          size: attachment.document?.size ?? null,
        })),
      })),
    };

    return this.prisma.report.create({
      data: {
        reporterId: userId,
        targetType: ReportTargetType.CONVERSATION,
        targetId: conversationId,
        conversationId,
        reason: dto.reason,
        details: dto.details ?? null,
        status: ReportStatus.OPEN,
        evidence: evidence as Prisma.InputJsonValue,
      },
    });
  }

  private async resolveOtherParticipant(
    dto: CreateConversationDto,
  ): Promise<string> {
    const otherId = dto.participantId ?? dto.userId ?? dto.recipientId;
    if (!otherId) {
      throw new BadRequestException('participantId is required');
    }
    return otherId;
  }

  private otherParticipantId(
    conversation: { participantOneId: string; participantTwoId: string },
    userId: string,
  ): string {
    return conversation.participantOneId === userId
      ? conversation.participantTwoId
      : conversation.participantOneId;
  }

  private async ensureParticipant(userId: string, conversationId: string) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: {
        id: true,
        petId: true,
        participantOneId: true,
        participantTwoId: true,
      },
    });

    if (
      !conversation ||
      (conversation.participantOneId !== userId &&
        conversation.participantTwoId !== userId)
    ) {
      // Non-participants receive the same 404 as a missing conversation.
      throw new NotFoundException('Conversation not found');
    }

    return conversation;
  }

  private async isBlockedBetween(a: string, b: string): Promise<boolean> {
    const block = await this.prisma.block.findFirst({
      where: {
        OR: [
          { blockerId: a, blockedId: b },
          { blockerId: b, blockedId: a },
        ],
      },
      select: { id: true },
    });
    return Boolean(block);
  }

  private async toConversationView(
    conversation: ConversationWithRelations,
    userId: string,
  ) {
    const otherId = this.otherParticipantId(conversation, userId);
    const blockedByMe = await this.prisma.block.findUnique({
      where: {
        blockerId_blockedId: { blockerId: userId, blockedId: otherId },
      },
      select: { id: true },
    });

    return {
      id: conversation.id,
      petId: conversation.petId,
      pet: conversation.pet,
      participantOneId: conversation.participantOneId,
      participantTwoId: conversation.participantTwoId,
      participantOne: conversation.participantOne,
      participantTwo: conversation.participantTwo,
      participants: conversation.participants.map((participant) => ({
        userId: participant.userId,
        lastReadAt: participant.lastReadAt,
        lastReadMessageId: participant.lastReadMessageId,
      })),
      // Never expose whether the other participant blocked the caller.
      blockedByMe: Boolean(blockedByMe),
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt,
    };
  }

  private serializeMessage(message: MessageWithAttachments) {
    return {
      id: message.id,
      conversationId: message.conversationId,
      senderId: message.senderId,
      // Stored and returned verbatim; never interpreted as HTML.
      body: message.body,
      attachments: (message.attachments ?? []).map((attachment) => ({
        id: attachment.id,
        documentId: attachment.documentId,
        document: attachment.document
          ? {
              id: attachment.document.id,
              fileName: attachment.document.fileName,
              mimeType: attachment.document.mimeType,
              size: attachment.document.size,
              kind: attachment.document.kind,
              status:
                attachment.document.status ??
                DocumentVerificationStatus.PENDING,
            }
          : null,
      })),
      createdAt: message.createdAt,
    };
  }
}
