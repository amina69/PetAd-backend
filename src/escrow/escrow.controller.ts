import {
  Controller,
  Get,
  Param,
  ParseBoolPipe,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ErrorResponseDto } from '../common/dto/error-response.dto';
import {
  EscrowResponseDto,
  EscrowStatusResponseDto,
} from './dto/escrow-response.dto';
import { EscrowViewService } from './escrow-view.service';
import type { EscrowViewer } from './escrow-view.service';

function viewer(user: CurrentUserPayload & { sub?: string }): EscrowViewer {
  return { userId: user.userId || (user.sub as string), role: user.role };
}

/**
 * Read-only escrow endpoints for the parties to an agreement and admins.
 * Nobody else learns whether an escrow exists: they get 404.
 */
@ApiTags('Escrow')
@ApiBearerAuth('JWT-auth')
@Controller('escrow')
@UseGuards(JwtAuthGuard)
export class EscrowController {
  constructor(private readonly escrows: EscrowViewService) {}

  @Get(':id')
  @ApiOperation({
    summary: 'Escrow detail with transaction links and event history',
    description:
      'For the parties to the agreement (adopter and owner, or custodian and pet owner) and admins. Never includes the escrow secret, its ciphertext or signer configuration.',
  })
  @ApiResponse({ status: 200, type: EscrowResponseDto })
  @ApiResponse({
    status: 404,
    type: ErrorResponseDto,
    description: 'No such escrow, or the caller is not a party to it',
  })
  getEscrow(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserPayload,
  ): Promise<EscrowResponseDto> {
    return this.escrows.getEscrow(id, viewer(user));
  }

  @Get(':id/status')
  // Polled by the escrow panel. Horizon is protected separately: a refresh
  // asks it at most once per escrow every 10 seconds.
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @ApiOperation({
    summary: 'Escrow status, optionally checked against Horizon',
  })
  @ApiQuery({
    name: 'refresh',
    required: false,
    type: Boolean,
    description:
      'Also report the escrow account as Horizon sees it (cached for 10 seconds)',
  })
  @ApiResponse({ status: 200, type: EscrowStatusResponseDto })
  @ApiResponse({
    status: 404,
    type: ErrorResponseDto,
    description: 'No such escrow, or the caller is not a party to it',
  })
  @ApiResponse({ status: 429, type: ErrorResponseDto })
  getStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserPayload,
    @Query('refresh', new ParseBoolPipe({ optional: true })) refresh?: boolean,
  ): Promise<EscrowStatusResponseDto> {
    return this.escrows.getStatus(id, viewer(user), refresh ?? false);
  }
}
