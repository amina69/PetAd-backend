import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  CurrentUser,
  type CurrentUserPayload,
} from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { Role } from '../../auth/enums/role.enum';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { RefundRequestsService } from './refund-requests.service';

export class RequestRefundDto {
  @ApiProperty({ minLength: 20, maxLength: 2000 })
  @IsString()
  @MinLength(20)
  @MaxLength(2000)
  reason!: string;
}

export class DecideRefundDto {
  @ApiProperty({ enum: ['approve', 'partial', 'deny'] })
  @IsIn(['approve', 'partial', 'deny'])
  action!: 'approve' | 'partial' | 'deny';

  @ApiProperty({ minLength: 1, maxLength: 2000 })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  @Matches(/^[1-9]\d{0,18}$/)
  amountMinor?: string;
}

@ApiTags('payments')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('payments')
export class RefundRequestsController {
  constructor(private readonly refunds: RefundRequestsService) {}

  @Post(':id/refund-request')
  @ApiOperation({ summary: 'Request a refund on your payment' })
  request(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: RequestRefundDto,
  ) {
    return this.refunds.request(id, user.userId, body.reason);
  }

  @Get(':id/refund-requests')
  @ApiOperation({
    summary: 'Read refund requests and decision reasons for your payment',
  })
  list(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserPayload,
  ) {
    return this.refunds.list(id, user.userId);
  }

  @Post(':id/refund-requests/:requestId/decision')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Record a refund decision without moving funds' })
  decide(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: DecideRefundDto,
  ) {
    return this.refunds.decide(id, requestId, user.userId, body);
  }
}
