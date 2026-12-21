import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Query,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
}
from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { DisputesService } from './disputes.service';
import { CreateDisputeCommentDto } from './dto/create-dispute-comment.dto';
import { ListDisputeCommentsDto } from './dto/list-dispute-comments.dto';

interface AuthRequest extends Request {
  user: { userId: string; role: string; sub?: string };
}

@Controller('disputes')
@UseGuards(JwtAuthGuard)
export class DisputesController {
  constructor(private readonly disputesService: DisputesService) {}

  @Get(':id')
  async getDispute(
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListDisputeCommentsDto,
  ) {
    const userId = req.user.userId || req.user.sub;
    const userRole = req.user.role;
    return this.disputesService.getDisputeWithComments(
      id,
      userId,
      userRole,
      query,
    );
  }

  @Post(':id/comments')
  @HttpCode(HttpStatus.CREATED)
  async postComment(
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateDisputeCommentDto,
  ) {
    const userId = req.user.userId || req.user.sub;
    const userRole = req.user.role;
    return this.disputesService.postComment(id, userId, userRole, dto);
  }
}
