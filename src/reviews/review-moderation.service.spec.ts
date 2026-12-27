import { ReviewVisibility } from '@prisma/client';
import type { EmailService } from '../email/email.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { TrustScoreService } from '../trust/trust-score.service';
import { ReviewModerationService } from './review-moderation.service';

describe('Review moderation', () => {
  function setup(visibility: ReviewVisibility = ReviewVisibility.VISIBLE) {
    const tx = {
      review: {
        findUnique: jest.fn().mockResolvedValue({
          visibility,
          subjectId: 'subject',
          reviewer: { email: 'reviewer@example.test', status: 'ACTIVE' },
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      reviewReport: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
      eventLog: { create: jest.fn() },
    };
    const prisma = {
      $transaction: (run: (db: typeof tx) => unknown) => run(tx),
    };
    const trust = { recomputeUser: jest.fn() };
    const email = { sendTransactionalEmail: jest.fn() };
    return {
      tx,
      trust,
      email,
      service: new ReviewModerationService(
        prisma as unknown as PrismaService,
        trust as unknown as TrustScoreService,
        email as unknown as EmailService,
      ),
    };
  }

  it('records hide and resolves reports atomically, then recomputes trust and notifies the reviewer', async () => {
    const { service, tx, trust, email } = setup();
    await expect(
      service.decide('review-id', 'admin', 'hide', 'Abusive comment'),
    ).resolves.toEqual({
      id: 'review-id',
      visibility: 'HIDDEN',
      changed: true,
    });
    expect(tx.review.updateMany).toHaveBeenCalledWith({
      where: { id: 'review-id', visibility: 'VISIBLE' },
      data: { visibility: 'HIDDEN' },
    });
    expect(tx.reviewReport.updateMany).toHaveBeenCalled();
    expect(tx.eventLog.create).toHaveBeenCalled();
    expect(trust.recomputeUser).toHaveBeenCalledWith('subject');
    expect(email.sendTransactionalEmail).toHaveBeenCalled();
  });

  it('does not delete preserved records or allow them to be restored', async () => {
    const { service, tx } = setup(ReviewVisibility.DELETED);
    await expect(
      service.decide('review-id', 'admin', 'restore', 'Undo'),
    ).rejects.toMatchObject({ status: 409 });
    expect(tx.eventLog.create).not.toHaveBeenCalled();
  });

  it('does not emit or notify when concurrent moderation wins', async () => {
    const { service, tx, email } = setup();
    tx.review.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.decide('review-id', 'admin', 'hide', 'Abuse'),
    ).rejects.toMatchObject({ status: 409 });
    expect(tx.eventLog.create).not.toHaveBeenCalled();
    expect(email.sendTransactionalEmail).not.toHaveBeenCalled();
  });
});
