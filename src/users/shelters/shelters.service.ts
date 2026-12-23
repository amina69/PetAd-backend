import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  Prisma,
  ShelterProfile,
  ShelterVerificationStatus,
  UserRole,
  UserStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { EventsService } from '../../events/events.service';
import { NotificationQueueService } from '../../jobs/services/notification-queue.service';
import { ErrorCode } from '../../common/exceptions/error-codes';
import {
  PaginatedResponseDto,
  PaginationMetaDto,
} from '../../common/dto/paginated-response.dto';
import { ApplyShelterDto } from './dto/shelter.dto';

/** Roles allowed to apply: a USER becomes a SHELTER once verified. */
export const SHELTER_APPLICANT_ROLES: readonly UserRole[] = [
  UserRole.USER,
  UserRole.SHELTER,
];

function conflict(code: ErrorCode, message: string): ConflictException {
  return new ConflictException({ code, message });
}

/** Why an account with an application in `status` may not apply again. */
function applyConflict(
  status: ShelterVerificationStatus,
): ConflictException | null {
  if (status === ShelterVerificationStatus.PENDING) {
    return conflict(
      ErrorCode.SHELTER_APPLICATION_PENDING,
      'A shelter application for this account is already being reviewed.',
    );
  }
  if (status === ShelterVerificationStatus.VERIFIED) {
    return conflict(
      ErrorCode.SHELTER_ALREADY_VERIFIED,
      'This account is already a verified shelter.',
    );
  }
  return null;
}

/** Registration numbers compare case- and spacing-insensitively. */
export function normaliseRegistrationNumber(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toUpperCase();
}

@Injectable()
export class SheltersService {
  private readonly logger = new Logger(SheltersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    @Optional()
    private readonly notifications?: NotificationQueueService,
  ) {}

  /**
   * Submit (or, after a rejection, resubmit) a shelter application. The
   * profile starts PENDING; nothing about the account changes until an admin
   * verifies it.
   */
  async apply(userId: string, dto: ApplyShelterDto): Promise<ShelterProfile> {
    const details = {
      orgName: dto.orgName.trim(),
      registrationNumber: normaliseRegistrationNumber(dto.registrationNumber),
      address: dto.address.trim(),
      phone: dto.phone.trim(),
    };

    const existing = await this.prisma.shelterProfile.findUnique({
      where: { userId },
      select: { id: true, verificationStatus: true },
    });
    const blocked = existing && applyConflict(existing.verificationStatus);
    if (blocked) throw blocked;

    let profile: ShelterProfile;
    try {
      if (existing) {
        // Only a REJECTED application may be resubmitted; the status guard
        // in the WHERE clause keeps two concurrent resubmissions safe.
        const { count } = await this.prisma.shelterProfile.updateMany({
          where: {
            id: existing.id,
            verificationStatus: ShelterVerificationStatus.REJECTED,
          },
          data: {
            ...details,
            verificationStatus: ShelterVerificationStatus.PENDING,
            verifiedAt: null,
            rejectedAt: null,
            rejectionReason: null,
            reviewedById: null,
          },
        });
        if (count === 0) {
          throw applyConflict(ShelterVerificationStatus.PENDING);
        }
        profile = await this.prisma.shelterProfile.findUniqueOrThrow({
          where: { id: existing.id },
        });
      } else {
        profile = await this.prisma.shelterProfile.create({
          data: { ...details, userId },
        });
      }
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw await this.uniqueViolation(userId, !existing);
      }
      throw error;
    }

    await this.events.logEvent({
      entityType: 'USER',
      entityId: userId,
      eventType: 'SHELTER_APPLIED',
      actorId: userId,
      payload: { shelterProfileId: profile.id, subjectId: userId },
    });

    return profile;
  }

  async getMine(userId: string): Promise<ShelterProfile> {
    const profile = await this.prisma.shelterProfile.findUnique({
      where: { userId },
    });
    if (!profile) {
      throw new NotFoundException('No shelter application for this account');
    }
    return profile;
  }

  /** Admin review queue, oldest application first. */
  async list(
    status: ShelterVerificationStatus | undefined,
    page = 1,
    limit = 20,
  ) {
    const where: Prisma.ShelterProfileWhereInput = status
      ? { verificationStatus: status }
      : {};
    const [items, total] = await Promise.all([
      this.prisma.shelterProfile.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.shelterProfile.count({ where }),
    ]);
    return new PaginatedResponseDto(
      items,
      new PaginationMetaDto(page, limit, total),
    );
  }

  /**
   * Approve a pending application. The account gets the SHELTER role (a
   * USER applicant is promoted), a SHELTER_VERIFIED event is logged and the
   * applicant is notified.
   */
  async verify(id: string, adminId: string): Promise<ShelterProfile> {
    const now = new Date();
    const profile = await this.prisma.$transaction(async (tx) => {
      await this.transitionPending(tx, id, {
        verificationStatus: ShelterVerificationStatus.VERIFIED,
        verifiedAt: now,
        rejectedAt: null,
        rejectionReason: null,
        reviewedById: adminId,
      });
      const updated = await tx.shelterProfile.findUniqueOrThrow({
        where: { id },
      });
      await tx.user.updateMany({
        where: { id: updated.userId, role: UserRole.USER },
        data: { role: UserRole.SHELTER },
      });
      return updated;
    });

    await this.events.logEvent({
      entityType: 'USER',
      entityId: profile.userId,
      eventType: 'SHELTER_VERIFIED',
      actorId: adminId,
      payload: { shelterProfileId: profile.id, subjectId: profile.userId },
    });
    await this.notify(
      profile,
      'PetAd: your shelter is verified',
      `Hello! ${profile.orgName} is now a verified shelter on PetAd. ` +
        'You can create and publish pet listings from your account.',
    );

    return profile;
  }

  /** Reject a pending application with a reason the applicant can see. */
  async reject(
    id: string,
    adminId: string,
    reason: string,
  ): Promise<ShelterProfile> {
    const profile = await this.prisma.$transaction(async (tx) => {
      await this.transitionPending(tx, id, {
        verificationStatus: ShelterVerificationStatus.REJECTED,
        rejectedAt: new Date(),
        rejectionReason: reason.trim(),
        verifiedAt: null,
        reviewedById: adminId,
      });
      return tx.shelterProfile.findUniqueOrThrow({ where: { id } });
    });

    await this.events.logEvent({
      entityType: 'USER',
      entityId: profile.userId,
      eventType: 'SHELTER_REJECTED',
      actorId: adminId,
      payload: { shelterProfileId: profile.id, subjectId: profile.userId },
    });
    await this.notify(
      profile,
      'PetAd: your shelter application was not approved',
      `Hello! The shelter application for ${profile.orgName} was not ` +
        `approved: ${profile.rejectionReason ?? ''}\n` +
        'You can correct the details and apply again.',
    );

    return profile;
  }

  /**
   * A unique index rejected the write. When creating, a concurrent request
   * may have created this user's profile first (user_id); otherwise the
   * registration number belongs to another shelter.
   */
  private async uniqueViolation(
    userId: string,
    creating: boolean,
  ): Promise<ConflictException> {
    if (creating) {
      const mine = await this.prisma.shelterProfile.findUnique({
        where: { userId },
        select: { verificationStatus: true },
      });
      const blocked = mine && applyConflict(mine.verificationStatus);
      if (blocked) return blocked;
    }
    return conflict(
      ErrorCode.SHELTER_REGISTRATION_NUMBER_TAKEN,
      'Another shelter is already registered with this registration number.',
    );
  }

  private async transitionPending(
    tx: Prisma.TransactionClient,
    id: string,
    data: Prisma.ShelterProfileUpdateManyMutationInput,
  ): Promise<void> {
    const { count } = await tx.shelterProfile.updateMany({
      where: { id, verificationStatus: ShelterVerificationStatus.PENDING },
      data,
    });
    if (count > 0) return;

    const exists = await tx.shelterProfile.findUnique({
      where: { id },
      select: { verificationStatus: true },
    });
    if (!exists) throw new NotFoundException('Shelter application not found');
    throw conflict(
      ErrorCode.SHELTER_APPLICATION_NOT_PENDING,
      `Only pending applications can be reviewed (this one is ${exists.verificationStatus}).`,
    );
  }

  /** Best effort: a queue outage must not undo a review decision. */
  private async notify(
    profile: ShelterProfile,
    subject: string,
    text: string,
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: profile.userId },
        select: { email: true, status: true },
      });
      if (!user?.email || user.status === UserStatus.DELETED) return;
      await this.notifications.enqueueSendTransactionalEmail({
        dto: { to: user.email, subject, text },
        metadata: {
          shelterProfileId: profile.id,
          verificationStatus: profile.verificationStatus,
        },
      });
    } catch (error) {
      this.logger.error(
        `Failed to enqueue shelter review notification | shelterProfileId=${profile.id} | reason=${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
