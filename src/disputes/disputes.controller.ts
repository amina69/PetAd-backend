import { Controller, Post, Body, Req, UseGuards, HttpException, HttpStatus, UsePipes, ValidationPipe } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { CreateDisputeDto } from './dto/create-dispute.dto';
import { Request } from 'express';


import { DisputesService } from './disputes.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

interface AuthRequest extends Request {
  user: { userId?: string; sub?: string; id?: string; role: string; email: string };
}
@ApiTags('disputes')
@Controller('disputes')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class DisputesController {
  constructor(private readonly disputesService: DisputesService) {}

  @Post()
  @UsePipes(new ValidationPipe({ transform: true }))
  @ApiOperation({ summary: 'Create a dispute' })
  @ApiResponse({ status: 201, description: 'Dispute opened successfully' })
  @ApiResponse({ status: 404, description: 'Non-party gets 404' })
  @ApiResponse({ status: 409, description: 'DISPUTE_ALREADY_OPEN' })
  async create(@Body() createDisputeDto: CreateDisputeDto, @Req() req: AuthRequest) {
    const userId = req.user?.userId || req.user?.sub || req.user?.id;
    return this.disputesService.createDispute(userId!, createDisputeDto);
  }
}
