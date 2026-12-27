import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequireVerifiedEmailGuard } from '../auth/guards/require-verified-email.guard';
import { RequireVerifiedEmail } from '../auth/decorators/require-verified-email.decorator';
import { MessagingService } from './messaging.service';
import { CreateConversationDto } from './dto/create-conversation.dto';
import { ListMessagesQueryDto } from './dto/list-messages.dto';
import { SendMessageDto } from './dto/send-message.dto';
import { MarkReadDto } from './dto/mark-read.dto';
import { ReportConversationDto } from './dto/report-conversation.dto';

interface AuthRequest extends Request {
  user: { userId?: string; sub?: string; role?: string };
}

@ApiTags('Messaging')
@ApiBearerAuth('JWT-auth')
@Controller()
@UseGuards(JwtAuthGuard)
export class MessagingController {
  constructor(private readonly messagingService: MessagingService) {}

  private userId(req: AuthRequest): string {
    return (req.user?.userId ?? req.user?.sub) as string;
  }

  @Post('conversations')
  @UseGuards(RequireVerifiedEmailGuard)
  @RequireVerifiedEmail()
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  @ApiOperation({
    summary: 'Create or return the conversation for a pet and participant pair',
  })
  @ApiResponse({ status: 201, description: 'Conversation created or returned' })
  createConversation(@Req() req: AuthRequest, @Body() dto: CreateConversationDto) {
    return this.messagingService.createConversation(this.userId(req), dto);
  }

  @Get('conversations')
  @ApiOperation({ summary: 'List conversations for the current user' })
  @ApiResponse({ status: 200, description: 'Conversations' })
  listConversations(@Req() req: AuthRequest) {
    return this.messagingService.listConversations(this.userId(req));
  }

  @Get('conversations/:id')
  @ApiOperation({ summary: 'Get one conversation (participants only)' })
  @ApiResponse({ status: 200, description: 'Conversation' })
  @ApiResponse({ status: 404, description: 'Conversation not found' })
  getConversation(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.messagingService.getConversation(this.userId(req), id);
  }

  @Get('conversations/:id/messages')
  @ApiOperation({
    summary: 'List messages newest first with cursor pagination',
  })
  @ApiResponse({ status: 200, description: 'A page of messages' })
  @ApiResponse({ status: 404, description: 'Conversation not found' })
  listMessages(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Query() query: ListMessagesQueryDto,
  ) {
    return this.messagingService.listMessages(this.userId(req), id, query);
  }

  @Post('conversations/:id/messages')
  @UseGuards(RequireVerifiedEmailGuard)
  @RequireVerifiedEmail()
  @Throttle({ default: { ttl: 60000, limit: 30 } })
  @ApiOperation({ summary: 'Send a message (30 messages per minute)' })
  @ApiResponse({ status: 201, description: 'Message accepted' })
  @ApiResponse({ status: 404, description: 'Conversation not found' })
  sendMessage(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.messagingService.sendMessage(this.userId(req), id, dto);
  }

  @Post('conversations/:id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Advance the read position and emit a receipt' })
  @ApiResponse({ status: 200, description: 'Read position updated' })
  @ApiResponse({ status: 404, description: 'Conversation not found' })
  markRead(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() dto: MarkReadDto = {},
  ) {
    return this.messagingService.markRead(this.userId(req), id, dto ?? {});
  }

  @Post('conversations/:id/report')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Report a conversation with an immutable evidence snapshot',
  })
  @ApiResponse({ status: 201, description: 'Report created' })
  @ApiResponse({ status: 404, description: 'Conversation not found' })
  reportConversation(
    @Req() req: AuthRequest,
    @Param('id') id: string,
    @Body() dto: ReportConversationDto,
  ) {
    return this.messagingService.reportConversation(
      this.userId(req),
      id,
      dto,
    );
  }

  @Post('users/:id/block')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Block a user (idempotent)' })
  @ApiResponse({ status: 200, description: 'User blocked' })
  @ApiResponse({ status: 404, description: 'User not found' })
  blockUser(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.messagingService.blockUser(this.userId(req), id);
  }
}
