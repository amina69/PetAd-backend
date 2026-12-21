import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async getPreferences(userId: string) {
    return this.prisma.notificationPreference.findMany({
      where: { userId },
    });
  }

  async updatePreference(userId: string, type: string, data: { inApp?: boolean; email?: boolean; push?: boolean }) {
    const securityTypes = ['PASSWORD_CHANGED', 'TWO_FACTOR_ENABLED', 'LOGIN_NEW_DEVICE', 'SECURITY'];
    if (securityTypes.includes(type) && (data.inApp === false || data.email === false || data.push === false)) {
      throw new UnprocessableEntityException('Security notification preferences cannot be disabled');
    }

    return this.prisma.notificationPreference.upsert({
      where: { userId_type: { userId, type } },
      update: {
        ...(data.inApp !== undefined && { inApp: data.inApp }),
        ...(data.email !== undefined && { email: data.email }),
        ...(data.push !== undefined && { push: data.push }),
      },
      create: {
        userId,
        type,
        inApp: data.inApp ?? true,
        email: data.email ?? true,
        push: data.push ?? true,
      },
    });
  }

  async shouldDeliver(userId: string, type: string, channel: 'inApp' | 'email' | 'push'): Promise<boolean> {
    const pref = await this.prisma.notificationPreference.findUnique({
      where: { userId_type: { userId, type } },
    });
    if (!pref) return true;
    return !!pref[channel];
  }
}
