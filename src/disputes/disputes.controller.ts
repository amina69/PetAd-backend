import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../auth/enums/role.enum';
import {
  CurrentUser,
  type CurrentUserPayload,
} from '../auth/decorators/current-user.decorator';
import { getActorId } from '../common/utils/actor-id';
import { DisputesService } from './disputes.service';
import {
  AdminListDisputesDto,
  ListDisputesDto,
} from './dto/list-disputes.dto';
import {
  AssignDisputeDto,
  ResolveDisputeDto,
} from './dto/dispute-transition.dto';

@ApiTags('Disputes')
@ApiBearerAuth('JWT-auth')
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class DisputesController {
  constructor(private readonly disputesService: DisputesService) {}

  @Get('disputes')
  @ApiOperation({
    summary: 'List disputes visible to the authenticated caller',
  })
  findAll(
    @CurrentUser() user: CurrentUserPayload,
    @Query() query: ListDisputesDto,
  ) {
    return this.disputesService.list(
      { userId: getActorId(user), role: user.role },
      query,
    );
  }

  @Get('admin/disputes')
  @Roles(Role.ADMIN)
  @ApiOperation({
    summary: 'List all disputes with admin filters',
  })
  findAllForAdmin(
    @CurrentUser() user: CurrentUserPayload,
    @Query() query: AdminListDisputesDto,
  ) {
    return this.disputesService.listForAdmin(
      { userId: getActorId(user), role: user.role },
      query,
    );
  }

  @Post('admin/disputes/:id/assign')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Assign a dispute to an admin and start review',
  })
  assign(
    @Param('id') id: string,
    @Body() dto: AssignDisputeDto,
    @CurrentUser() user: CurrentUserPayload,
  ) {
    return this.disputesService.assign(
      id,
      getActorId(user),
      user.role,
      dto,
    );
  }

  @Post('admin/disputes/:id/resolve')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Resolve a dispute with an outcome and written note',
  })
  resolve(
    @Param('id') id: string,
    @Body() dto: ResolveDisputeDto,
    @CurrentUser() user: CurrentUserPayload,
  ) {
    return this.disputesService.resolve(
      id,
      getActorId(user),
      user.role,
      dto,
    );
  }

  @Post('disputes/:id/withdraw')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Withdraw an open dispute as its filer',
  })
  withdraw(
    @Param('id') id: string,
    @CurrentUser() user: CurrentUserPayload,
  ) {
    return this.disputesService.withdraw(id, getActorId(user));
  }
}
