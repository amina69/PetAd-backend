import { Controller, Post, Body, UseGuards, Req, HttpCode, HttpStatus } from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequireVerifiedEmailGuard } from '../auth/guards/require-verified-email.guard';
import { RequireVerifiedEmail } from '../auth/decorators/require-verified-email.decorator';
import { DisputesService } from './disputes.service';
import { CreateDisputeDto } from './dto/create-dispute.dto';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

interface AuthRequest extends Request {
  user: { userId?: string; sub?: string; role: string; email: string };
}

@ApiTags('disputes')
@Controller('disputes')
@UseGuards(JwtAuthGuard, RequireVerifiedEmailGuard)
@RequireVerifiedEmail()
export class DisputesController {
  constructor(private readonly disputesService: DisputesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Open a new dispute on an escrow/entity' })
  @ApiResponse({ status: 201, description: 'Dispute successfully opened and escrow set to DISPUTED' })
  @ApiResponse({ status: 404, description: 'Entity not found or non-party access' })
  @ApiResponse({ status: 409, description: 'DISPUTE_ALREADY_OPEN' })
  async createDispute(@Req() req: AuthRequest, @Body() dto: CreateDisputeDto) {
    const filerId = (req.user.userId || req.user.sub) as string;
    return this.disputesService.createDispute(filerId, dto);
  }
}
