import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { Role } from '../../auth/enums/role.enum';
import {
  ApplyShelterDto,
  ListShelterApplicationsDto,
  RejectShelterDto,
  ShelterProfileDto,
} from './dto/shelter.dto';
import { SheltersService } from './shelters.service';

interface AuthRequest extends Request {
  user: { userId?: string; sub?: string; role?: string };
}

function actorId(req: AuthRequest): string {
  const id = req.user?.userId ?? req.user?.sub;
  if (!id) throw new UnauthorizedException('User not authenticated');
  return id;
}

@ApiTags('Shelters')
@ApiBearerAuth('JWT-auth')
@Controller('shelters')
@UseGuards(JwtAuthGuard, RolesGuard)
export class SheltersController {
  constructor(private readonly shelters: SheltersService) {}

  @Post('apply')
  @Roles(Role.USER, Role.SHELTER)
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @ApiOperation({
    summary: 'Apply to become a verified shelter',
    description:
      'Submits the organisation details for admin review. A rejected application can be resubmitted; a pending or verified one cannot.',
  })
  @ApiCreatedResponse({ type: ShelterProfileDto })
  @ApiConflictResponse({
    description:
      'SHELTER_APPLICATION_PENDING, SHELTER_ALREADY_VERIFIED or SHELTER_REGISTRATION_NUMBER_TAKEN',
  })
  apply(@Req() req: AuthRequest, @Body() dto: ApplyShelterDto) {
    return this.shelters.apply(actorId(req), dto);
  }

  @Get('me')
  @Roles(Role.USER, Role.SHELTER)
  @ApiOperation({ summary: 'Get the status of my shelter application' })
  @ApiOkResponse({ type: ShelterProfileDto })
  @ApiNotFoundResponse({ description: 'No application for this account' })
  getMine(@Req() req: AuthRequest) {
    return this.shelters.getMine(actorId(req));
  }

  @Get()
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'List shelter applications (Admin only)',
    description: 'Oldest first, optionally filtered by verification status.',
  })
  @ApiOkResponse({ description: 'Paginated shelter applications' })
  @ApiForbiddenResponse({ description: 'Admin role required' })
  list(@Query() query: ListShelterApplicationsDto) {
    return this.shelters.list(query.status, query.page, query.limit);
  }

  @Patch(':id/verify')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify a shelter application (Admin only)',
    description:
      'Marks the shelter VERIFIED, gives the account the SHELTER role, emits SHELTER_VERIFIED and notifies the applicant.',
  })
  @ApiOkResponse({ type: ShelterProfileDto })
  @ApiNotFoundResponse({ description: 'Shelter application not found' })
  @ApiConflictResponse({ description: 'SHELTER_APPLICATION_NOT_PENDING' })
  verify(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.shelters.verify(id, actorId(req));
  }

  @Patch(':id/reject')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reject a shelter application (Admin only)',
    description:
      'Marks the application REJECTED with a reason, emits SHELTER_REJECTED and notifies the applicant.',
  })
  @ApiOkResponse({ type: ShelterProfileDto })
  @ApiNotFoundResponse({ description: 'Shelter application not found' })
  @ApiConflictResponse({ description: 'SHELTER_APPLICATION_NOT_PENDING' })
  reject(
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectShelterDto,
  ) {
    return this.shelters.reject(id, actorId(req), dto.reason);
  }
}
