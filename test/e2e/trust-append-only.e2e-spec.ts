import { randomUUID } from 'crypto';
import { PrismaService } from '../../src/prisma/prisma.service';

/**
 * trust_events and trust_score_history are append-only at the database level
 * (BE-141): rows can never be updated and can only disappear through a
 * foreign-key cascade, so account erasure keeps working.
 */
describe('Trust tables are append-only', () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function seedTrustRows() {
    const user = await prisma.user.create({
      data: { email: `trust_append_only_${randomUUID()}@test.com` },
    });
    const source = await prisma.eventLog.create({
      data: {
        entityType: 'USER',
        entityId: user.id,
        eventType: 'DOCUMENT_VERIFIED',
        payload: { subjectId: user.id },
      },
    });
    await prisma.trustEventSource.create({
      data: { sourceEventId: source.id },
    });
    const trustEvent = await prisma.trustEvent.create({
      data: {
        sourceEventId: source.id,
        subjectUserId: user.id,
        type: 'DOCUMENT_VERIFIED',
        occurredAt: new Date(),
      },
    });
    const history = await prisma.trustScoreHistory.create({
      data: {
        userId: user.id,
        score: 52,
        band: 'FAIR',
        algorithmVersion: 'trust-v1',
        eventCount: 1,
        computedAt: new Date(),
      },
    });
    return { user, source, trustEvent, history };
  }

  it('rejects updates and direct deletes of trust events', async () => {
    const { user, source, trustEvent } = await seedTrustRows();

    await expect(
      prisma.trustEvent.update({
        where: { id: trustEvent.id },
        data: { weight: 5 },
      }),
    ).rejects.toThrow(/trust_events is append-only/);
    await expect(
      prisma.trustEvent.delete({ where: { id: trustEvent.id } }),
    ).rejects.toThrow(/trust_events is append-only/);

    await prisma.user.delete({ where: { id: user.id } });
    await prisma.eventLog.delete({ where: { id: source.id } });
  });

  it('rejects updates and direct deletes of score history', async () => {
    const { user, source, history } = await seedTrustRows();

    await expect(
      prisma.trustScoreHistory.update({
        where: { id: history.id },
        data: { score: 99 },
      }),
    ).rejects.toThrow(/trust_score_history is append-only/);
    await expect(
      prisma.trustScoreHistory.deleteMany({ where: { userId: user.id } }),
    ).rejects.toThrow(/trust_score_history is append-only/);

    await prisma.user.delete({ where: { id: user.id } });
    await prisma.eventLog.delete({ where: { id: source.id } });
  });

  it('lets account erasure cascade through both tables', async () => {
    const { user, source } = await seedTrustRows();

    await prisma.user.delete({ where: { id: user.id } });

    await expect(
      prisma.trustEvent.count({ where: { subjectUserId: user.id } }),
    ).resolves.toBe(0);
    await expect(
      prisma.trustScoreHistory.count({ where: { userId: user.id } }),
    ).resolves.toBe(0);
    await prisma.eventLog.delete({ where: { id: source.id } });
  });
});
