import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../auth/enums/role.enum';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PlatformOverviewService } from './platform-overview.service';

@ApiTags('Analytics')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('admin/analytics')
export class PlatformOverviewController {
  constructor(private readonly platform: PlatformOverviewService) {}

  @Get('overview')
  @ApiOperation({
    summary: 'Platform analytics aggregated by UTC day, week or month',
  })
  @ApiQuery({ name: 'from', type: String, example: '2026-12-01' })
  @ApiQuery({ name: 'to', type: String, example: '2026-12-31' })
  @ApiQuery({
    name: 'granularity',
    required: false,
    enum: ['day', 'week', 'month'],
  })
  overview(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('granularity') granularity?: string,
  ) {
    return this.platform.overview(from, to, granularity);
  }
}
