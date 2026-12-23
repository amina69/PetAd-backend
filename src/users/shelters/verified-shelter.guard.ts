import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ShelterVerificationStatus, UserRole } from '@prisma/client';
import type { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { ErrorCode } from '../../common/exceptions/error-codes';

interface AuthenticatedRequest extends Request {
  user?: { sub?: string; userId?: string; role?: string };
}

/**
 * Blocks SHELTER accounts whose application has not been verified by an
 * admin (BE-025). Use it after JwtAuthGuard and RolesGuard on every route
 * that creates or changes a pet listing. Admins pass; other roles are left
 * to RolesGuard.
 *
 * The status is read from the database on each request, so a JWT issued
 * before a decision can never unlock (or keep) listing rights.
 */
@Injectable()
export class VerifiedShelterGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const userId = request.user?.userId ?? request.user?.sub;
    if (!userId) throw new UnauthorizedException();

    if (request.user?.role !== UserRole.SHELTER) return true;

    const profile = await this.prisma.shelterProfile.findUnique({
      where: { userId },
      select: { verificationStatus: true },
    });

    if (profile?.verificationStatus !== ShelterVerificationStatus.VERIFIED) {
      throw new ForbiddenException({
        code: ErrorCode.SHELTER_NOT_VERIFIED,
        message:
          'Your shelter must be verified before it can create or publish pet listings.',
        details: {
          verificationStatus: profile?.verificationStatus ?? null,
        },
      });
    }

    return true;
  }
}
