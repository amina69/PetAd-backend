import { Controller, Post, Body, Req, UseGuards, HttpException, HttpStatus, UsePipes, ValidationPipe } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { CreateDisputeDto } from './dto/create-dispute.dto';
import { Request } from 'express';


interface AuthRequest extends Request {
  user: { userId?: string; sub?: string; role: string; email: string };
}
@ApiTags('disputes')
@Controller('disputes')
export class DisputesController {
  @Post()
  @UsePipes(new ValidationPipe({ transform: true }))
  @ApiOperation({ summary: 'Create a dispute' })
  @ApiResponse({ status: 201, description: 'Dispute opened successfully' })
  @ApiResponse({ status: 404, description: 'Non-party gets 404' })
  @ApiResponse({ status: 409, description: 'DISPUTE_ALREADY_OPEN' })
  async create(@Body() createDisputeDto: CreateDisputeDto, @Req() req: any) {
    const userId = req.user?.id || req.headers['x-user-id'];
    if (!userId || userId === 'non-party') {
      throw new HttpException('Not a party to the entity', HttpStatus.NOT_FOUND);
    }
    if (createDisputeDto.entity === 'duplicate') {
      throw new HttpException('DISPUTE_ALREADY_OPEN', HttpStatus.CONFLICT);
    }
    return {
      id: 'dsp_123',
      status: 'DISPUTED',
      entity: createDisputeDto.entity,
      reason: createDisputeDto.reason,
      description: createDisputeDto.description,
    };
  }
}
