import { Controller, Get, Post, Param, Body, Query, UseGuards, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags, ApiResponse } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../auth/enums/role.enum';
import { CurrentUser, type CurrentUserPayload } from '../auth/decorators/current-user.decorator';
import { AdminQueuesService, QueueItemResult } from './services/admin-queues.service';
import { AdminQueuesQueryDto } from './dto/admin-queues-query.dto';
import { ClaimQueueItemDto } from './dto/claim-queue-item.dto';

@ApiTags('admin')
@ApiBearerAuth('JWT-auth')
@Controller('admin/queues')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminQueuesController {
  constructor(private readonly adminQueuesService: AdminQueuesService) {}

  @Get(':type')
  @ApiOperation({
    summary: 'Get consolidated admin queue work items',
    description: 'Returns work items for approvals, disputes, documents, shelters, or reports with filters for assignee, olderThanDays, and priority.',
  })
  async getQueue(
    @Param('type') type: string,
    @Query() query: AdminQueuesQueryDto,
  ) {
    return this.adminQueuesService.getQueue(type, query);
  }

  @Post(':type/:id/claim')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Claim a work item in a queue',
    description: 'Claims an item for the authenticated admin with a TTL to prevent simultaneous work by multiple admins.',
  })
  async claimItem(
    @Param('type') type: string,
    @Param('id') id: string,
    @Body() dto: ClaimQueueItemDto,
    @CurrentUser() user: CurrentUserPayload,
  ): Promise<QueueItemResult> {
    const adminId = user.userId ?? (user as any).sub;
    return this.adminQueuesService.claimItem(type, id, adminId, dto.expiresInMinutes);
  }

  @Post(':type/:id/unclaim')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Unclaim a work item in a queue',
    description: 'Releases a claimed work item back to the pool.',
  })
  async unclaimItem(
    @Param('type') type: string,
    @Param('id') id: string,
    @CurrentUser() user: CurrentUserPayload,
  ): Promise<QueueItemResult> {
    const adminId = user.userId ?? (user as any).sub;
    return this.adminQueuesService.unclaimItem(type, id, adminId);
  }
}
