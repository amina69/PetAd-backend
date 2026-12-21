import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  type CurrentUserPayload,
} from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../auth/enums/role.enum';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ShelterMetricsService } from './shelter-metrics.service';

@ApiTags('Analytics')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SHELTER, Role.ADMIN)
@Controller('analytics/shelters')
export class ShelterMetricsController {
  constructor(private readonly shelters: ShelterMetricsService) {}

  @Get(':id')
  @ApiOperation({ summary: 'Privacy-thresholded shelter performance metrics' })
  get(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() viewer: CurrentUserPayload,
  ) {
    return this.shelters.get(id, viewer);
  }
}
