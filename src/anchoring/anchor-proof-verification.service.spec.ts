import { ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { TtlCacheService } from '../common/cache/ttl-cache.service';
import type {
  AnchorChainReader,
  OnChainAnchorTransaction,
} from './anchor-chain.reader';
import { AnchorProofVerificationService } from './anchor-proof-verification.service';
import { merkleLeafHash, merkleNodeHash } from './merkle-proof';

const PLATFORM = 'GPLATFORMACCOUNT';
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const TX = 'a'.repeat(64);

// A two-event batch: root = node(leaf(e1), leaf(e2)).
const e1 = sha('event-1');
const e2 = sha('event-2');
const ROOT = merkleNodeHash(merkleLeafHash(e1), merkleLeafHash(e2));
const proofForE1 = {
  eventHash: e1,
  path: [{ hash: merkleLeafHash(e2), position: 'right' as const }],
  txHash: TX,
};

function anchorTx(
  overrides: Partial<OnChainAnchorTransaction> = {},
): OnChainAnchorTransaction {
  return {
    hash: TX,
    ledger: 123,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    sourceAccount: PLATFORM,
    successful: true,
    roots: [{ source: 'memo', root: ROOT }],
    ...overrides,
  };
}

function setup(
  tx: OnChainAnchorTransaction | null = anchorTx(),
  config: Record<string, string | undefined> = {
    'stellar.publicKey': PLATFORM,
    'stellar.network': 'testnet',
  },
) {
  const chain: AnchorChainReader & { readTransaction: jest.Mock } = {
    readTransaction: jest.fn().mockResolvedValue(tx),
  };
  const service = new AnchorProofVerificationService(
    chain,
    { get: (key: string) => config[key] } as never,
    new TtlCacheService(),
  );
  return { service, chain };
}

describe('AnchorProofVerificationService', () => {
  it('accepts a proof whose recomputed root is anchored by the platform', async () => {
    const { service } = setup();

    const result = await service.verify(proofForE1);

    expect(result).toEqual({
      valid: true,
      anchoredAt: '2026-12-01T10:00:00.000Z',
      txHash: TX,
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${TX}`,
    });
    // Only hashes and chain metadata come back, never event data.
    expect(Object.keys(result).sort()).toEqual([
      'anchoredAt',
      'explorerUrl',
      'txHash',
      'valid',
    ]);
  });

  it('accepts the second leaf with a left sibling', async () => {
    const { service } = setup();
    await expect(
      service.verify({
        eventHash: e2,
        path: [{ hash: merkleLeafHash(e1), position: 'left' }],
        txHash: TX,
      }),
    ).resolves.toMatchObject({ valid: true });
  });

  it.each([
    [
      'a tampered sibling',
      { path: [{ hash: sha('forged'), position: 'right' as const }] },
    ],
    [
      'a flipped position',
      { path: [{ hash: merkleLeafHash(e2), position: 'left' as const }] },
    ],
    ['a different event hash', { eventHash: sha('event-3') }],
  ])('returns valid=false for %s', async (_label, change) => {
    const { service } = setup();

    await expect(service.verify({ ...proofForE1, ...change })).resolves.toEqual(
      {
        valid: false,
        reason: 'ROOT_NOT_ANCHORED',
        anchoredAt: null,
        txHash: null,
        explorerUrl: null,
      },
    );
  });

  it('flags a claimed root that the path does not lead to', async () => {
    const { service, chain } = setup();
    await expect(
      service.verify({ ...proofForE1, merkleRoot: sha('other root') }),
    ).resolves.toMatchObject({ valid: false, reason: 'ROOT_MISMATCH' });
    expect(chain.readTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ['TX_NOT_FOUND', null],
    ['TX_FAILED', anchorTx({ successful: false })],
    ['UNTRUSTED_ANCHOR_ACCOUNT', anchorTx({ sourceAccount: 'GSOMEONEELSE' })],
  ])('returns %s', async (reason, tx) => {
    const { service } = setup(tx);
    await expect(service.verify(proofForE1)).resolves.toMatchObject({
      valid: false,
      reason,
    });
  });

  it('matches a manage_data root only under the requested batch key', async () => {
    const tx = anchorTx({
      roots: [{ source: 'manage_data', key: 'petad:v1:batch-7', root: ROOT }],
    });

    await expect(
      setup(tx).service.verify({ ...proofForE1, batchId: 'batch-7' }),
    ).resolves.toMatchObject({ valid: true });
    await expect(
      setup(tx).service.verify({ ...proofForE1, batchId: 'batch-8' }),
    ).resolves.toMatchObject({ valid: false, reason: 'ROOT_NOT_ANCHORED' });
    await expect(setup(tx).service.verify(proofForE1)).resolves.toMatchObject({
      valid: true,
    });
  });

  it('caches answers briefly', async () => {
    const { service, chain } = setup();

    await service.verify(proofForE1);
    await service.verify({ ...proofForE1, txHash: TX.toUpperCase() });

    expect(chain.readTransaction).toHaveBeenCalledTimes(1);
  });

  it('does not cache an outage', async () => {
    const { service, chain } = setup();
    chain.readTransaction
      .mockRejectedValueOnce(new ServiceUnavailableException())
      .mockResolvedValueOnce(anchorTx());

    await expect(service.verify(proofForE1)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(service.verify(proofForE1)).resolves.toMatchObject({
      valid: true,
    });
  });

  it('refuses to answer when no anchoring account is configured', async () => {
    const { service } = setup(anchorTx(), {});
    await expect(service.verify(proofForE1)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it.each([
    ['mainnet', `https://stellar.expert/explorer/public/tx/${TX}`],
    ['futurenet', null],
  ])('links %s transactions to %s', async (network, explorerUrl) => {
    const { service } = setup(anchorTx(), {
      'stellar.publicKey': PLATFORM,
      'stellar.network': network,
    });
    await expect(service.verify(proofForE1)).resolves.toMatchObject({
      explorerUrl,
    });
  });
});
