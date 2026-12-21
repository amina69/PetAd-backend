import { Controller, Get, Put, Body, Param, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiResponse, ApiParam } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { NotificationPreferencesService } from './notification-preferences.service';
import { UpdateNotificationPreferenceDto } from './dto/update-notification-preference.dto';

@ApiTags('Notifications')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('notifications/preferences')
export class NotificationPreferencesController {
  constructor(private readonly preferencesService: NotificationPreferencesService) {}

  @Get()
  @ApiOperation({ summary: 'Get notification preferences', operationId: 'getNotificationPreferences' })
  @ApiResponse({ status: 200, description: 'List of notification preferences.' })
  async getPreferences(@CurrentUser('sub') userId: string) {
    return this.preferencesService.getPreferences(userId);
  }

  @Put(':type')
  @ApiOperation({ summary: 'Update notification preference for a type', operationId: 'updateNotificationPreference' })
  @ApiParam({ name: 'type', description: 'Notification type' })
  @ApiResponse({ status: 200, description: 'Preference updated successfully.' })
  @ApiResponse({ status: 422, description: 'Security notifications cannot be disabled.' })
  async updatePreference(
    @CurrentUser('sub') userId: string,
    @Param('type') type: string,
    @Body() dto: UpdateNotificationPreferenceDto,
  ) {
    return this.preferencesService.updatePreference(userId, type, dto);
  }
}
