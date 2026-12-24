import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PaymentPurpose, PaymentStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { computeRefundCap } from '../settlement';
import { parseMinorUnits } from '../money';

type Payment = {
  id: string;
  userId: string;
  status: PaymentStatus;
  purpose: PaymentPurpose;
  amountMinor: bigint;
  refundedAmountMinor: bigint;
  settlementRefundMinor: bigint | null;
  currency: string;
};

type Row = {
  id: string;
  reason: string;
  status: string;
  created_at: Date;
  decision_reason: string | null;
  approved_amount_minor: bigint | null;
  decided_at: Date | null;
};

type Decision = {
  action: 'approve' | 'partial' | 'deny';
  reason: string;
  amountMinor?: string;
};

export function refundAllowance(payment: Payment): bigint {
  if (
    (payment.status !== PaymentStatus.PAID &&
      payment.status !== PaymentStatus.PARTIALLY_REFUNDED) ||
    payment.purpose === PaymentPurpose.FEE ||
    payment.purpose === PaymentPurpose.REFUND ||
    (payment.purpose === PaymentPurpose.DEPOSIT &&
      payment.settlementRefundMinor === null)
  )
    return 0n;
  return computeRefundCap(payment);
}

function serialize(row: Row, currency: string) {
  return {
    id: row.id,
    reason: row.reason,
    status: row.status,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    decisionReason: row.decision_reason,
    approvedAmount:
      row.approved_amount_minor === null
        ? null
        : {
            amountMinor: row.approved_amount_minor.toString(),
            currency,
          },
  };
}

@Injectable()
export class RefundRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  private async payment(
    tx: Prisma.TransactionClient,
    paymentId: string,
    lock: boolean,
    ownerId?: string,
  ) {
    const [payment] = await tx.$queryRaw<Payment[]>(Prisma.sql`
      SELECT id, user_id AS "userId", status, purpose, amount_minor AS "amountMinor",
             refunded_amount_minor AS "refundedAmountMinor",
             settlement_refund_minor AS "settlementRefundMinor", currency
      FROM payments WHERE id = ${paymentId}
      ${ownerId === undefined ? Prisma.empty : Prisma.sql`AND user_id = ${ownerId}`}
      ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}
    `);
    if (!payment) throw new NotFoundException('Payment not found');
    return payment;
  }

  async request(paymentId: string, userId: string, reason: string) {
    const trimmed = reason.trim();
    if (trimmed.length < 20)
      throw new BadRequestException(
        'Reason must contain at least 20 characters',
      );
    return this.prisma.$transaction(async (tx) => {
      const payment = await this.payment(tx, paymentId, true, userId);
      if (refundAllowance(payment) <= 0n)
        throw new ConflictException('Payment is not refundable');
      const [row] = await tx.$queryRaw<Row[]>`
        INSERT INTO payment_refund_requests (id, payment_id, reason)
        VALUES (${randomUUID()}, ${paymentId}, ${trimmed})
        ON CONFLICT (payment_id) WHERE status IN ('PENDING', 'APPROVED_PENDING_SETTLEMENT') DO NOTHING
        RETURNING *
      `;
      if (!row)
        throw new ConflictException(
          'Payment already has an open refund request',
        );
      return serialize(row, payment.currency);
    });
  }

  async list(paymentId: string, ownerId: string) {
    const payment = await this.payment(this.prisma, paymentId, false, ownerId);
    const rows = await this.prisma.$queryRaw<Row[]>`
      SELECT * FROM payment_refund_requests WHERE payment_id = ${paymentId}
      ORDER BY created_at DESC, id DESC LIMIT 50
    `;
    return rows.map((row) => serialize(row, payment.currency));
  }

  async decide(
    paymentId: string,
    requestId: string,
    adminId: string,
    input: Decision,
  ) {
    const reason = input.reason.trim();
    if (!reason) throw new BadRequestException('A decision reason is required');
    if (input.action !== 'partial' && input.amountMinor !== undefined) {
      throw new BadRequestException('Only partial decisions accept an amount');
    }
    return this.prisma.$transaction(async (tx) => {
      const payment = await this.payment(tx, paymentId, true);
      const [existing] = await tx.$queryRaw<Row[]>`
        SELECT * FROM payment_refund_requests WHERE id = ${requestId} AND payment_id = ${paymentId}
      `;
      if (!existing) throw new NotFoundException('Refund request not found');
      if (existing.status !== 'PENDING')
        throw new ConflictException('Refund request already decided');
      let amount: bigint | null = null;
      if (input.action !== 'deny') {
        const cap = refundAllowance(payment);
        if (cap <= 0n)
          throw new ConflictException('Payment is no longer refundable');
        if (input.action === 'partial' && input.amountMinor === undefined) {
          throw new BadRequestException('Partial approval requires an amount');
        }
        amount =
          input.action === 'partial'
            ? parseMinorUnits(input.amountMinor!)
            : cap;
        if (amount <= 0n || amount > cap)
          throw new BadRequestException(
            'Amount exceeds the refundable balance or is not positive',
          );
      }
      const status =
        input.action === 'deny' ? 'DENIED' : 'APPROVED_PENDING_SETTLEMENT';
      const [row] = await tx.$queryRaw<Row[]>`
        UPDATE payment_refund_requests
        SET status = ${status}, decided_at = CURRENT_TIMESTAMP, decided_by = ${adminId},
            decision_reason = ${reason}, approved_amount_minor = ${amount}
        WHERE id = ${requestId} AND payment_id = ${paymentId} AND status = 'PENDING'
        RETURNING *
      `;
      if (!row) throw new ConflictException('Refund request already decided');
      return serialize(row, payment.currency);
    });
  }
}
