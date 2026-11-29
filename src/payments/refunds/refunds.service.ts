import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  EventEntityType,
  EventType,
  PaymentPurpose,
  PaymentStatus,
  Prisma,
  RefundRequestStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { EventsService } from '../../events/events.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { PaymentsService } from '../payments.service';
import type { PaymentView } from '../dto/payment-response.dto';
import { parseMinorUnits } from '../money';
import {
  ApproveRefundDto,
  CreateRefundRequestDto,
  DenyRefundDto,
} from '../dto/refund-request.dto';

/** A refund may only be requested within this window after the payment. */
export const REFUND_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_REQUEST_REASON_LENGTH = 20;
const MIN_DECISION_REASON_LENGTH = 10;

export interface Refundability {
  eligible: boolean;
  /** Remaining refundable amount in integer minor units, as a string. */
  remainingAmountMinor: string;
  reason?: string;
  openRequestId?: string;
}

interface RefundablePayment {
  id: string;
  status: PaymentStatus;
  purpose: PaymentPurpose;
  amountMinor: bigint;
  refundedAmountMinor: bigint;
  currency: string;
  paidAt: Date | null;
  settlementRefundMinor: bigint | null;
  refundRequests?: Array<{ id: string; status: RefundRequestStatus }>;
}

export interface RefundRequestView {
  id: string;
  paymentId: string;
  status: RefundRequestStatus;
  reason: string;
  requestedAmountMinor: string | null;
  approvedAmountMinor: string | null;
  decisionReason: string | null;
  decidedAt: string | null;
  createdAt: string;
}

/**
 * Eligibility rules for refund requests.
 *
 * The rules mirror what `PaymentsService.refund` will accept, so a request can
 * never be approved for an amount or a payment the refund path then rejects.
 */
export function computeRefundability(
  payment: RefundablePayment,
  now: Date = new Date(),
): Refundability {
  const remainingAmountMinor =
    payment.amountMinor - payment.refundedAmountMinor;
  const openRequest = payment.refundRequests?.find(
    (request) => request.status === RefundRequestStatus.PENDING,
  );

  const base = {
    remainingAmountMinor: remainingAmountMinor.toString(),
    ...(openRequest ? { openRequestId: openRequest.id } : {}),
  };

  if (payment.purpose === PaymentPurpose.FEE) {
    return {
      eligible: false,
      reason: 'Platform fee payments are not refundable',
      ...base,
    };
  }

  if (
    payment.status !== PaymentStatus.PAID &&
    payment.status !== PaymentStatus.PARTIALLY_REFUNDED
  ) {
    return {
      eligible: false,
      reason: `Payment is ${payment.status.toLowerCase()} and cannot be refunded`,
      ...base,
    };
  }

  if (remainingAmountMinor <= 0n) {
    return {
      eligible: false,
      reason: 'Payment has already been fully refunded',
      ...base,
    };
  }

  if (!payment.paidAt) {
    return {
      eligible: false,
      reason: 'Payment has not been settled yet',
      ...base,
    };
  }

  if (
    payment.purpose === PaymentPurpose.DEPOSIT &&
    payment.settlementRefundMinor === null
  ) {
    return {
      eligible: false,
      reason: 'A deposit must be settled before it can be refunded',
      ...base,
    };
  }

  const windowEndsAt = new Date(
    payment.paidAt.getTime() + REFUND_WINDOW_DAYS * DAY_MS,
  );

  if (now > windowEndsAt) {
    return {
      eligible: false,
      reason: `The ${REFUND_WINDOW_DAYS}-day refund window has closed`,
      ...base,
    };
  }

  if (openRequest) {
    return {
      eligible: false,
      reason: 'A refund request for this payment is already under review',
      ...base,
    };
  }

  return { eligible: true, ...base };
}

/**
 * Refund requests and admin decisions.
 *
 * The request is the audit trail of a user asking for their money back; the
 * money itself is always moved by `PaymentsService.refund`, so refunds keep a
 * single implementation (provider hand-off + ledger lines + cap guard).
 *
 * State changes run inside a transaction holding a PostgreSQL advisory lock for
 * the payment, so concurrent requests/decisions for the same payment serialise.
 */
@Injectable()
export class RefundsService {
  private readonly logger = new Logger(RefundsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly events: EventsService,
    private readonly notifications: NotificationsService,
  ) {}

  async createRequest(
    paymentId: string,
    requesterId: string,
    dto: CreateRefundRequestDto,
  ): Promise<RefundRequestView> {
    const reason = this.normaliseReason(dto.reason, MIN_REQUEST_REASON_LENGTH);

    const created = await this.withPaymentLock(paymentId, async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        include: { refundRequests: true },
      });

      // Only the payer can ask for their money back, and another user's
      // payment must not be disclosed.
      if (!payment || payment.userId !== requesterId) {
        throw new NotFoundException('Payment not found');
      }

      const eligibility = computeRefundability(payment);

      if (!eligibility.eligible) {
        throw new ConflictException({
          code: 'PAYMENT_NOT_REFUNDABLE',
          message:
            eligibility.reason ??
            `Payment can only be refunded within ${REFUND_WINDOW_DAYS} days`,
        });
      }

      const remaining = BigInt(eligibility.remainingAmountMinor);
      const requestedAmountMinor =
        dto.amountMinor === undefined
          ? remaining
          : parseMinorUnits(dto.amountMinor);

      if (requestedAmountMinor <= 0n || requestedAmountMinor > remaining) {
        throw new BadRequestException({
          code: 'INVALID_REFUND_AMOUNT',
          message:
            'Refund amount must be an integer number of minor units between 1 ' +
            `and ${eligibility.remainingAmountMinor}`,
        });
      }

      const request = await tx.refundRequest.create({
        data: {
          paymentId,
          requesterId,
          reason,
          requestedAmountMinor,
        },
      });

      return { request, currency: payment.currency };
    });

    await this.events.logEvent({
      entityType: EventEntityType.PAYMENT,
      entityId: paymentId,
      eventType: EventType.REFUND_REQUESTED,
      actorId: requesterId,
      payload: {
        refundRequestId: created.request.id,
        requestedAmountMinor: created.request.requestedAmountMinor?.toString(),
      },
    });

    await this.notifications.notifyUser(requesterId, {
      subject: 'Refund request received',
      text:
        `We received your refund request for ` +
        `${created.request.requestedAmountMinor?.toString() ?? '0'} ` +
        `${created.currency} (minor units). ` +
        'You will be notified once an administrator reviews it.',
    });

    return this.toView(created.request);
  }

  /**
   * Approves a pending request. Omitting `amountMinor` approves the requested
   * amount; a smaller amount is recorded as a partial approval.
   */
  async approve(requestId: string, adminId: string, dto: ApproveRefundDto) {
    const decisionReason = this.normaliseReason(
      dto.reason,
      MIN_DECISION_REASON_LENGTH,
    );

    const request = await this.prisma.refundRequest.findUnique({
      where: { id: requestId },
      include: { payment: true },
    });

    if (!request) {
      throw new NotFoundException('Refund request not found');
    }

    if (request.status !== RefundRequestStatus.PENDING) {
      throw new ConflictException({
        code: 'REFUND_REQUEST_ALREADY_DECIDED',
        message: `Refund request is already ${request.status.toLowerCase()}`,
      });
    }

    const payment = request.payment;
    const remaining = payment.amountMinor - payment.refundedAmountMinor;
    const requested = request.requestedAmountMinor ?? remaining;
    const amountMinor =
      dto.amountMinor === undefined
        ? requested
        : parseMinorUnits(dto.amountMinor);

    if (amountMinor <= 0n) {
      throw new BadRequestException({
        code: 'INVALID_REFUND_AMOUNT',
        message: 'Refund amount must be a positive number of minor units',
      });
    }

    if (amountMinor > remaining) {
      throw new ConflictException({
        code: 'REFUND_EXCEEDS_BALANCE',
        message:
          `Refund of ${amountMinor.toString()} exceeds the remaining ` +
          `refundable balance of ${remaining.toString()}`,
      });
    }

    const partial = amountMinor < requested;
    const decidedAt = new Date();

    // Claim the decision before moving money so two administrators cannot both
    // issue a refund for the same request.
    const claimed = await this.prisma.refundRequest.updateMany({
      where: { id: requestId, status: RefundRequestStatus.PENDING },
      data: {
        status: partial
          ? RefundRequestStatus.PARTIALLY_APPROVED
          : RefundRequestStatus.APPROVED,
        approvedAmountMinor: amountMinor,
        decidedById: adminId,
        decisionReason,
        decidedAt,
      },
    });

    if (claimed.count !== 1) {
      throw new ConflictException({
        code: 'REFUND_REQUEST_ALREADY_DECIDED',
        message: 'Refund request was already decided',
      });
    }

    let paymentView: PaymentView;
    try {
      // `PaymentsService.refund` owns the cap guard, the provider hand-off and
      // the ledger lines; a failure leaves the request open again below.
      paymentView = await this.payments.refund(
        { userId: adminId, role: 'ADMIN' },
        payment.id,
        {
          amountMinor: amountMinor.toString(),
          reason: decisionReason,
        },
      );
    } catch (error) {
      await this.prisma.refundRequest.updateMany({
        where: {
          id: requestId,
          status: {
            in: [
              RefundRequestStatus.APPROVED,
              RefundRequestStatus.PARTIALLY_APPROVED,
            ],
          },
          decidedById: adminId,
          decidedAt,
        },
        data: {
          status: RefundRequestStatus.PENDING,
          approvedAmountMinor: null,
          decidedById: null,
          decisionReason: null,
          decidedAt: null,
        },
      });
      throw error;
    }

    await this.events.logEvent({
      entityType: EventEntityType.PAYMENT,
      entityId: payment.id,
      eventType: EventType.PAYMENT_REFUNDED,
      actorId: adminId,
      payload: {
        refundRequestId: requestId,
        approvedAmountMinor: amountMinor.toString(),
        refundedAmountMinor: paymentView.refundedAmountMinor,
        status: paymentView.status,
      },
    });

    await this.events.logEvent({
      entityType: EventEntityType.PAYMENT,
      entityId: payment.id,
      eventType: EventType.REFUND_APPROVED,
      actorId: adminId,
      payload: {
        refundRequestId: requestId,
        partial,
        reason: decisionReason,
      },
    });

    await this.notifications.notifyUser(request.requesterId, {
      subject: 'Refund request approved',
      text:
        `Your refund request was approved for ${amountMinor.toString()} ` +
        `${payment.currency} (minor units). Reason: ${decisionReason}`,
    });

    const decided = await this.prisma.refundRequest.findUniqueOrThrow({
      where: { id: requestId },
    });

    return {
      request: this.toView(decided),
      payment: paymentView,
    };
  }

  async deny(requestId: string, adminId: string, dto: DenyRefundDto) {
    const decisionReason = this.normaliseReason(
      dto.reason,
      MIN_DECISION_REASON_LENGTH,
    );

    const request = await this.prisma.refundRequest.findUnique({
      where: { id: requestId },
      select: { id: true, paymentId: true, status: true, requesterId: true },
    });

    if (!request) {
      throw new NotFoundException('Refund request not found');
    }

    const denied = await this.prisma.refundRequest.updateMany({
      where: { id: requestId, status: RefundRequestStatus.PENDING },
      data: {
        status: RefundRequestStatus.DENIED,
        decidedById: adminId,
        decisionReason,
        decidedAt: new Date(),
      },
    });

    if (denied.count !== 1) {
      throw new ConflictException({
        code: 'REFUND_REQUEST_ALREADY_DECIDED',
        message: 'Refund request was already decided',
      });
    }

    await this.events.logEvent({
      entityType: EventEntityType.PAYMENT,
      entityId: request.paymentId,
      eventType: EventType.REFUND_DENIED,
      actorId: adminId,
      payload: {
        refundRequestId: requestId,
        reason: decisionReason,
      },
    });

    await this.notifications.notifyUser(request.requesterId, {
      subject: 'Refund request denied',
      text: `Your refund request was denied. Reason: ${decisionReason}`,
    });

    const decided = await this.prisma.refundRequest.findUniqueOrThrow({
      where: { id: requestId },
    });

    return this.toView(decided);
  }

  private async withPaymentLock<T>(
    paymentId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${paymentId}))`;
      return work(tx);
    });
  }

  private normaliseReason(reason: string, minLength: number): string {
    const trimmed = (reason ?? '').trim();

    if (trimmed.length < minLength) {
      throw new BadRequestException(
        `A reason of at least ${minLength} characters is required`,
      );
    }

    return trimmed;
  }

  private toView(request: {
    id: string;
    paymentId: string;
    status: RefundRequestStatus;
    reason: string;
    requestedAmountMinor: bigint | null;
    approvedAmountMinor: bigint | null;
    decisionReason: string | null;
    decidedAt: Date | null;
    createdAt: Date;
  }): RefundRequestView {
    return {
      id: request.id,
      paymentId: request.paymentId,
      status: request.status,
      reason: request.reason,
      requestedAmountMinor: request.requestedAmountMinor?.toString() ?? null,
      approvedAmountMinor: request.approvedAmountMinor?.toString() ?? null,
      decisionReason: request.decisionReason,
      decidedAt: request.decidedAt?.toISOString() ?? null,
      createdAt: request.createdAt.toISOString(),
    };
  }
}
