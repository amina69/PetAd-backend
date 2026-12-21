import { Controller, Get, Put, Body, Param, HttpException, HttpStatus } from '@nestjs/common';

@Controller('notifications/preferences')
export class NotificationPreferencesController {
  private preferencesStore = new Map<string, any>();

  @Get(':userId')
  getPreferences(@Param('userId') userId: string) {
    return this.preferencesStore.get(userId) || {
      security: { inApp: true, email: true, push: true },
      marketing: { inApp: false, email: false, push: false },
    };
  }

  @Put(':userId')
  updatePreferences(@Param('userId') userId: string, @Body() body: any) {
    if (body.type && body.type.toLowerCase().includes('security') && (body.inApp === false || body.email === false || body.push === false)) {
      throw new HttpException('Security notifications cannot be disabled', HttpStatus.UNPROCESSABLE_ENTITY);
    }
    this.preferencesStore.set(userId, body);
    return { success: true, body };
  }
}
