import {
  Controller,
  Post,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import { CheckPolicy } from '../common/policies/check-policy.decorator';
import { PolicyAction, PolicySubject } from '../common/policies/policy.types';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequireVerifiedEmailGuard } from '../auth/guards/require-verified-email.guard';
import { RequireVerifiedEmail } from '../auth/decorators/require-verified-email.decorator';
import {
  CurrentUser,
  type CurrentUserPayload,
} from '../auth/decorators/current-user.decorator';
import { CustodyService } from './custody.service';
import { CreateCustodyDto } from './dto/create-custody.dto';
import { CustodyResponseDto } from './dto/custody-response.dto';

@ApiTags('custody')
@Controller('custody')
export class CustodyController {
  constructor(private readonly custodyService: CustodyService) {}

  @Post()
  @UseGuards(JwtAuthGuard, RequireVerifiedEmailGuard)
  @RequireVerifiedEmail()
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Create a custody agreement',
    description:
      'Request temporary custody of an available pet for a specified time period with optional deposit',
  })
  @ApiResponse({
    status: 201,
    description: 'Custody agreement successfully created',
    type: CustodyResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'Bad Request - Pet unavailable, invalid dates, or validation errors',
    schema: {
      example: {
        statusCode: 400,
        message: 'Pet already has an active custody agreement',
        error: 'Bad Request',
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Missing or invalid JWT token',
    schema: {
      example: {
        statusCode: 401,
        message: 'Unauthorized',
      },
    },
  })
  @ApiResponse({
    status: 404,
    description: 'Not Found - Pet does not exist',
    schema: {
      example: {
        statusCode: 404,
        message: 'Pet with id {petId} not found',
        error: 'Not Found',
      },
    },
  })
  async createCustody(
    @CurrentUser() user: CurrentUserPayload,
    @Body() createCustodyDto: CreateCustodyDto,
  ): Promise<CustodyResponseDto> {
    return this.custodyService.createCustody(user.userId, createCustodyDto);
  }

  @Post(':id/return')
  @UseGuards(JwtAuthGuard)
  @CheckPolicy(PolicyAction.RETURN, PolicySubject.CUSTODY)
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Return custody agreement',
    description:
      'End custody agreement successfully. Releases escrow and updates trust score positively',
  })
  @ApiResponse({
    status: 200,
    description: 'Custody successfully returned',
    type: CustodyResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Bad Request - Custody not active',
  })
  @ApiResponse({
    status: 404,
    description:
      'Not Found - Custody does not exist, or you are not its holder',
  })
  async returnCustody(
    @Param('id', ParseUUIDPipe) custodyId: string,
  ): Promise<CustodyResponseDto> {
    return this.custodyService.returnCustody(custodyId);
  }

  @Post(':id/violation')
  @UseGuards(JwtAuthGuard)
  @CheckPolicy(PolicyAction.REPORT_VIOLATION, PolicySubject.CUSTODY)
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Mark custody as violation',
    description:
      'Report custody violation. Refunds escrow and penalizes trust score',
  })
  @ApiResponse({
    status: 200,
    description: 'Custody marked as violation',
    type: CustodyResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Bad Request - Custody not active',
  })
  @ApiResponse({
    status: 404,
    description:
      'Not Found - Custody does not exist, or you are neither its holder nor the pet owner',
  })
  async violationCustody(
    @Param('id', ParseUUIDPipe) custodyId: string,
  ): Promise<CustodyResponseDto> {
    return this.custodyService.violationCustody(custodyId);
  }
}
