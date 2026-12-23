import * as fs from 'fs';
import * as path from 'path';
import { TrustScoreService } from './trust-score.service';
import type { TrustScoreResult } from './scoring/trust-scoring.types';

function modelBlock(schema: string, model: string): string {
  const match = new RegExp(`\\nmodel ${model} \\{([\\s\\S]*?)\\n\\}`).exec(
    schema,
  );
  if (!match) throw new Error(`model ${model} not found in schema.prisma`);
  return match[1];
}

describe('TrustScoreService', () => {
  const result: TrustScoreResult = {
    score: 61.5,
    band: 'GOOD',
    version: 'trust-v1',
    factors: [],
    eventCount: 3,
    asOf: '2026-12-01T00:00:00.000Z',
  };
  const asOf = new Date('2026-12-01T00:00:00.000Z');

  function setup(current: { score: number; algorithmVersion: string } | null) {
    const tx = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ trustScore: 50 }),
        update: jest.fn().mockResolvedValue({}),
      },
      trustScore: {
        findUnique: jest.fn().mockResolvedValue(current),
        upsert: jest.fn().mockResolvedValue({}),
      },
      trustScoreHistory: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      trustEvent: { findMany: jest.fn().mockResolvedValue([]) },
      trustScore: { findUnique: jest.fn().mockResolvedValue(current) },
      adoption: { count: jest.fn().mockResolvedValue(0) },
      custody: { count: jest.fn().mockResolvedValue(0) },
      escrow: { count: jest.fn().mockResolvedValue(0) },
      $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    };
    const scoring = { calculate: jest.fn().mockReturnValue(result) };
    const anchors = { latestAnchorBatch: jest.fn().mockResolvedValue(null) };
    const events = { logEvent: jest.fn().mockResolvedValue({}) };
    const service = new TrustScoreService(
      prisma as never,
      scoring as never,
      anchors as never,
      events as never,
    );
    return { service, tx, events };
  }

  it('appends a history row and refreshes the cached score when the score changes', async () => {
    const { service, tx, events } = setup({
      score: 50,
      algorithmVersion: 'trust-v1',
    });

    await service.recomputeUser('user-1', { asOf });

    expect(tx.trustScoreHistory.create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        score: 61.5,
        band: 'GOOD',
        algorithmVersion: 'trust-v1',
        eventCount: 3,
        computedAt: asOf,
      },
    });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { trustScore: 61.5 },
    });
    expect(events.logEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'TRUST_SCORE_UPDATED' }),
    );
  });

  it('records a history row for a new algorithm version even at the same score', async () => {
    const { service, tx } = setup({
      score: 61.5,
      algorithmVersion: 'trust-v0',
    });

    await service.recomputeUser('user-1', { asOf });

    expect(tx.trustScoreHistory.create).toHaveBeenCalledTimes(1);
  });

  it('does not add history when a forced recompute finds no change', async () => {
    const { service, tx } = setup({
      score: 61.5,
      algorithmVersion: 'trust-v1',
    });

    await service.recomputeUser('user-1', { asOf, force: true });

    expect(tx.trustScore.upsert).toHaveBeenCalled();
    expect(tx.trustScoreHistory.create).not.toHaveBeenCalled();
  });

  it('writes nothing when there is no drift and no force', async () => {
    const { service, tx } = setup({
      score: 61.5,
      algorithmVersion: 'trust-v1',
    });

    await service.recomputeUser('user-1', { asOf });

    expect(tx.trustScore.upsert).not.toHaveBeenCalled();
    expect(tx.trustScoreHistory.create).not.toHaveBeenCalled();
    expect(tx.user.update).not.toHaveBeenCalled();
  });
});

describe('trust data model (schema.prisma)', () => {
  const schema = fs.readFileSync(
    path.resolve(__dirname, '../../prisma/schema.prisma'),
    'utf8',
  );

  it('requires every trust event to reference the domain event that caused it', () => {
    const trustEvent = modelBlock(schema, 'TrustEvent');
    expect(trustEvent).toMatch(/\n\s*sourceEventId\s+String\s/);
    expect(trustEvent).toMatch(
      /\n\s*source\s+TrustEventSource\s+@relation\(fields: \[sourceEventId\], references: \[sourceEventId\]/,
    );

    const source = modelBlock(schema, 'TrustEventSource');
    expect(source).toMatch(/\n\s*sourceEventId\s+String\s+@id/);
    expect(source).toMatch(
      /\n\s*event\s+EventLog\s+@relation\(fields: \[sourceEventId\], references: \[id\]/,
    );
  });

  it('keeps an append-only score history per user', () => {
    const history = modelBlock(schema, 'TrustScoreHistory');
    for (const field of ['userId', 'score', 'algorithmVersion', 'computedAt']) {
      expect(history).toMatch(new RegExp(`\\n\\s*${field}\\s+\\w+\\s`));
    }
  });
});
