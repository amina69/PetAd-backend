import { PaymentPurpose, PaymentStatus } from '@prisma/client';
import { refundAllowance } from './refund-requests.service';

const payment = {
  id: 'payment',
  userId: 'owner',
  status: PaymentStatus.PARTIALLY_REFUNDED,
  purpose: PaymentPurpose.TOPUP,
  amountMinor: 1000n,
  refundedAmountMinor: 300n,
  settlementRefundMinor: null,
  currency: 'USD',
};

describe('refund request eligibility', () => {
  it('caps a new decision at the paid-minus-refunded amount', () => {
    expect(refundAllowance(payment)).toBe(700n);
  });

  it('does not allow a refund for an unpaid or unsettled payment', () => {
    expect(refundAllowance({ ...payment, status: PaymentStatus.PENDING })).toBe(
      0n,
    );
    expect(
      refundAllowance({ ...payment, purpose: PaymentPurpose.DEPOSIT }),
    ).toBe(0n);
  });
});
