import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../auth/enums/role.enum';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { GeoAnalyticsService } from './geo-analytics.service';

@ApiTags('Analytics')
@ApiBearerAuth('JWT-auth')
@Controller('admin/analytics/geography')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class GeoAnalyticsController {
  constructor(private readonly geo: GeoAnalyticsService) {}

  @Get()
  @ApiOperation({
    summary: 'Get privacy-suppressed adoption patterns by region',
  })
  patterns() {
    return this.geo.patterns();
  }
}
