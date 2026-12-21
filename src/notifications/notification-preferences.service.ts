import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateNotificationPreferenceDto } from './dto/update-notification-preference.dto';

const SECURITY_TYPES = ['PASSWORD_CHANGE', 'TWO_FACTOR', 'NEW_DEVICE_LOGIN'];

const DEFAULT_PREFERENCES: Record<string, { inApp: boolean; email: boolean; push: boolean }> = {
  MARKETING: { inApp: false, email: false, push: false },
  PROMOTIONS: { inApp: false, email: false, push: false },
  PASSWORD_CHANGE: { inApp: true, email: true, push: true },
  TWO_FACTOR: { inApp: true, email: true, push: true },
  NEW_DEVICE_LOGIN: { inApp: true, email: true, push: true },
  DEFAULT: { inApp: true, email: true, push: true },
};

@Injectable()
export class NotificationPreferencesService {
  constructor(private readonly prisma: PrismaService) {}

  async getPreferences(userId: string) {
    const records = await this.prisma.notificationPreference.findMany({
      where: { userId },
    });

    const typeMap = new Map(records.map((r) => [r.type, r]));
    const types = [
      'PASSWORD_CHANGE',
      'TWO_FACTOR',
      'NEW_DEVICE_LOGIN',
      'MARKETING',
      'PROMOTIONS',
      'ADOPTION',
      'CUSTODY',
      'ESCROW',
      'GENERAL',
    ];

    return types.map((type) => {
      const existing = typeMap.get(type);
      if (existing) {
        return existing;
      }
      const defaults = DEFAULT_PREFERENCES[type] || DEFAULT_PREFERENCES.DEFAULT;
      return {
        userId,
        type,
        inApp: defaults.inApp,
        email: defaults.email,
        push: defaults.push,
      };
    });
  }

  async updatePreference(userId: string, type: string, dto: UpdateNotificationPreferenceDto) {
    if (SECURITY_TYPES.includes(type)) {
      if (dto.inApp === false || dto.email === false || dto.push === false) {
        throw new UnprocessableEntityException('Security notifications cannot be disabled');
      }
    }

    const existing = await this.prisma.notificationPreference.findUnique({
      where: { userId_type: { userId, type } },
    });

    const defaults = DEFAULT_PREFERENCES[type] || DEFAULT_PREFERENCES.DEFAULT;

    const inApp = dto.inApp !== undefined ? dto.inApp : existing ? existing.inApp : defaults.inApp;
    const email = dto.email !== undefined ? dto.email : existing ? existing.email : defaults.email;
    const push = dto.push !== undefined ? dto.push : existing ? existing.push : defaults.push;

    return this.prisma.notificationPreference.upsert({
      where: { userId_type: { userId, type } },
      update: { inApp, email, push },
      create: { userId, type, inApp, email, push },
    });
  }

  async shouldDeliver(userId: string, type: string, channel: string): Promise<boolean> {
    const record = await this.prisma.notificationPreference.findUnique({
      where: { userId_type: { userId, type } },
    });

    if (!record) {
      const defaults = DEFAULT_PREFERENCES[type] || DEFAULT_PREFERENCES.DEFAULT;
      if (channel === 'inApp') return defaults.inApp;
      if (channel === 'email') return defaults.email;
      if (channel === 'push') return defaults.push;
      return true;
    }

    if (channel === 'inApp') return record.inApp;
    if (channel === 'email') return record.email;
    if (channel === 'push') return record.push;
    return true;
  }
}
