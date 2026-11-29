import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { RefundsService } from './refunds.service';

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000);

const basePayment = {
  id: 'pay-1',
  userId: 'payer-1',
  purpose: 'TOPUP',
  amountMinor: 10000n,
  refundedAmountMinor: 0n,
  settlementRefundMinor: null as bigint | null,
  currency: 'XLM',
  status: 'PAID',
  escrowId: 'esc-1',
  paidAt: daysAgo(2),
  createdAt: daysAgo(2),
  updatedAt: daysAgo(2),
  refundRequests: [] as Array<{ id: string; status: string }>,
};

const pendingRequest = (overrides: Record<string, unknown> = {}) => ({
  id: 'req-1',
  paymentId: 'pay-1',
  requesterId: 'payer-1',
  reason: 'The adoption was cancelled after payment',
  requestedAmountMinor: 6000n,
  approvedAmountMinor: null as bigint | null,
  status: 'PENDING',
  decidedById: null,
  decisionReason: null,
  decidedAt: null,
  createdAt: daysAgo(1),
  ...overrides,
});

function callArgs<T>(mock: jest.Mock): T[] {
  const calls = mock.mock.calls as unknown as T[][];
  return calls.map((args) => args[0]);
}

interface PrismaMock {
  $transaction: jest.Mock;
  $executeRaw: jest.Mock;
  payment: { findUnique: jest.Mock };
  refundRequest: {
    findUnique: jest.Mock;
    findUniqueOrThrow: jest.Mock;
    create: jest.Mock;
    updateMany: jest.Mock;
  };
}

function build() {
  const prisma: PrismaMock = {
    $transaction: jest.fn((work: (tx: PrismaMock) => unknown) => work(prisma)),
    $executeRaw: jest.fn().mockResolvedValue(1),
    payment: {
      findUnique: jest.fn(),
    },
    refundRequest: {
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
  };

  const payments = {
    refund: jest.fn().mockResolvedValue({
      id: 'pay-1',
      status: 'PARTIALLY_REFUNDED',
      refundedAmountMinor: '3000',
    }),
  };
  const events = { logEvent: jest.fn().mockResolvedValue(undefined) };
  const notifications = { notifyUser: jest.fn().mockResolvedValue(true) };

  const service = new RefundsService(
    prisma as never,
    payments as never,
    events as never,
    notifications as never,
  );

  return { service, prisma, payments, events, notifications };
}

describe('RefundsService', () => {
  describe('createRequest', () => {
    it('rejects a reason shorter than 20 characters', async () => {
      const { service, prisma } = build();

      await expect(
        service.createRequest('pay-1', 'payer-1', {
          reason: 'too short',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('hides another user’s payment behind a 404', async () => {
      const { service, prisma } = build();
      prisma.payment.findUnique.mockResolvedValue({
        ...basePayment,
        userId: 'someone-else',
      });

      await expect(
        service.createRequest('pay-1', 'payer-1', {
          reason: 'The adoption was cancelled after payment',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses an ineligible (fully refunded) payment', async () => {
      const { service, prisma } = build();
      prisma.payment.findUnique.mockResolvedValue({
        ...basePayment,
        status: 'REFUNDED',
        refundedAmountMinor: 10000n,
      });

      await expect(
        service.createRequest('pay-1', 'payer-1', {
          reason: 'The adoption was cancelled after payment',
        }),
      ).rejects.toMatchObject({ response: { code: 'PAYMENT_NOT_REFUNDABLE' } });
    });

    it('blocks a duplicate open request', async () => {
      const { service, prisma } = build();
      prisma.payment.findUnique.mockResolvedValue({
        ...basePayment,
        refundRequests: [{ id: 'req-open', status: 'PENDING' }],
      });

      await expect(
        service.createRequest('pay-1', 'payer-1', {
          reason: 'The adoption was cancelled after payment',
        }),
      ).rejects.toMatchObject({ response: { code: 'PAYMENT_NOT_REFUNDABLE' } });
    });

    it('allows at most the remaining refundable amount', async () => {
      const { service, prisma } = build();
      prisma.payment.findUnique.mockResolvedValue({
        ...basePayment,
        refundedAmountMinor: 2500n,
      });

      await expect(
        service.createRequest('pay-1', 'payer-1', {
          reason: 'The adoption was cancelled after payment',
          amountMinor: '8000',
        }),
      ).rejects.toMatchObject({ response: { code: 'INVALID_REFUND_AMOUNT' } });
    });

    it('creates a request, logs the event and notifies the requester', async () => {
      const { service, prisma, events, notifications } = build();
      prisma.payment.findUnique.mockResolvedValue(basePayment);
      prisma.refundRequest.create.mockResolvedValue(pendingRequest());

      const result = await service.createRequest('pay-1', 'payer-1', {
        reason: 'The adoption was cancelled after payment',
      });

      expect(result.requestedAmountMinor).toBe('6000');
      expect(result.status).toBe('PENDING');
      expect(events.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'REFUND_REQUESTED' }),
      );
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'payer-1',
        expect.objectContaining({ subject: 'Refund request received' }),
      );
    });
  });

  describe('approve', () => {
    it('never refunds more than the paid-minus-refunded balance', async () => {
      const { service, prisma, payments } = build();
      prisma.refundRequest.findUnique.mockResolvedValue(
        pendingRequest({ payment: basePayment }),
      );

      await expect(
        service.approve('req-1', 'admin-1', {
          amountMinor: '20000',
          reason: 'Approved after review of the case',
        }),
      ).rejects.toMatchObject({ response: { code: 'REFUND_EXCEEDS_BALANCE' } });

      expect(prisma.refundRequest.updateMany).not.toHaveBeenCalled();
      expect(payments.refund).not.toHaveBeenCalled();
    });

    it('rejects a request that was already decided', async () => {
      const { service, prisma, payments } = build();
      prisma.refundRequest.findUnique.mockResolvedValue(
        pendingRequest({ status: 'DENIED', payment: basePayment }),
      );

      await expect(
        service.approve('req-1', 'admin-1', {
          reason: 'Approved after review of the case',
        }),
      ).rejects.toMatchObject({
        response: { code: 'REFUND_REQUEST_ALREADY_DECIDED' },
      });

      expect(payments.refund).not.toHaveBeenCalled();
    });

    it('records a partial approval and issues the refund', async () => {
      const { service, prisma, payments, events, notifications } = build();
      prisma.refundRequest.findUnique.mockResolvedValue(
        pendingRequest({ payment: basePayment }),
      );
      prisma.refundRequest.updateMany.mockResolvedValue({ count: 1 });
      prisma.refundRequest.findUniqueOrThrow.mockResolvedValue(
        pendingRequest({
          status: 'PARTIALLY_APPROVED',
          approvedAmountMinor: 3000n,
          decisionReason: 'Half of the escrow was already released',
        }),
      );

      const result = await service.approve('req-1', 'admin-1', {
        amountMinor: '3000',
        reason: 'Half of the escrow was already released',
      });

      const claim = callArgs<{
        where: { id: string; status: string };
        data: {
          status: string;
          approvedAmountMinor: bigint;
          decidedById: string;
        };
      }>(prisma.refundRequest.updateMany)[0];
      expect(claim.where).toEqual({ id: 'req-1', status: 'PENDING' });
      expect(claim.data.status).toBe('PARTIALLY_APPROVED');
      expect(claim.data.approvedAmountMinor).toBe(3000n);
      expect(claim.data.decidedById).toBe('admin-1');
      expect(payments.refund).toHaveBeenCalledWith(
        { userId: 'admin-1', role: 'ADMIN' },
        'pay-1',
        {
          amountMinor: '3000',
          reason: 'Half of the escrow was already released',
        },
      );
      expect(result.request.status).toBe('PARTIALLY_APPROVED');
      expect(result.payment.refundedAmountMinor).toBe('3000');
      expect(events.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'PAYMENT_REFUNDED' }),
      );
      expect(events.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'REFUND_APPROVED' }),
      );
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'payer-1',
        expect.objectContaining({ subject: 'Refund request approved' }),
      );
    });

    it('reopens the request when the refund itself fails', async () => {
      const { service, prisma, payments } = build();
      prisma.refundRequest.findUnique.mockResolvedValue(
        pendingRequest({ payment: basePayment }),
      );
      prisma.refundRequest.updateMany.mockResolvedValue({ count: 1 });
      payments.refund.mockRejectedValue(new ConflictException('declined'));

      await expect(
        service.approve('req-1', 'admin-1', {
          reason: 'Approved after review of the case',
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      const revert = callArgs<{ data: { status: string } }>(
        prisma.refundRequest.updateMany,
      ).at(-1);
      expect(revert?.data.status).toBe('PENDING');
    });

    it('returns 404 for an unknown request', async () => {
      const { service, prisma } = build();
      prisma.refundRequest.findUnique.mockResolvedValue(null);

      await expect(
        service.approve('missing', 'admin-1', {
          reason: 'Approved after review of the case',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('deny', () => {
    it('records the reason and notifies the requester', async () => {
      const { service, prisma, events, notifications } = build();
      prisma.refundRequest.findUnique.mockResolvedValue({
        id: 'req-1',
        paymentId: 'pay-1',
        requesterId: 'payer-1',
        status: 'PENDING',
      });
      prisma.refundRequest.updateMany.mockResolvedValue({ count: 1 });
      prisma.refundRequest.findUniqueOrThrow.mockResolvedValue(
        pendingRequest({
          status: 'DENIED',
          decisionReason: 'The custody agreement is still active',
        }),
      );

      const result = await service.deny('req-1', 'admin-1', {
        reason: 'The custody agreement is still active',
      });

      const denial = callArgs<{
        where: { id: string; status: string };
        data: { status: string; decisionReason: string };
      }>(prisma.refundRequest.updateMany)[0];
      expect(denial.where).toEqual({ id: 'req-1', status: 'PENDING' });
      expect(denial.data.status).toBe('DENIED');
      expect(denial.data.decisionReason).toBe(
        'The custody agreement is still active',
      );
      expect(result.decisionReason).toBe(
        'The custody agreement is still active',
      );
      expect(events.logEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'REFUND_DENIED' }),
      );
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        'payer-1',
        expect.objectContaining({ subject: 'Refund request denied' }),
      );
    });

    it('requires a decision reason', async () => {
      const { service } = build();

      await expect(
        service.deny('req-1', 'admin-1', { reason: 'nope' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('returns 404 for an unknown request', async () => {
      const { service, prisma } = build();
      prisma.refundRequest.findUnique.mockResolvedValue(null);

      await expect(
        service.deny('missing', 'admin-1', {
          reason: 'The custody agreement is still active',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
