import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { createHash } from 'crypto';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';
import {
  ANCHOR_CHAIN_READER,
  OnChainAnchorTransaction,
} from '../../src/anchoring/anchor-chain.reader';
import {
  merkleLeafHash,
  merkleNodeHash,
} from '../../src/anchoring/merkle-proof';

process.env.JWT_SECRET =
  process.env.JWT_SECRET ?? 'test-super-secret-jwt-key-for-ci-pipeline';

const PLATFORM = 'GDPETADANCHORACCOUNTFORE2ETESTSXXXXXXXXXXXXXXXXXXXXXXXXX';
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

// A three-event batch anchored in one transaction: the third leaf is
// promoted, so root = node(node(l1, l2), l3).
const [e1, e2, e3] = ['e1', 'e2', 'e3'].map(sha);
const [l1, l2, l3] = [e1, e2, e3].map(merkleLeafHash);
const ROOT = merkleNodeHash(merkleNodeHash(l1, l2), l3);
const TX = sha('anchor-tx');

const chain: Record<string, OnChainAnchorTransaction> = {
  [TX]: {
    hash: TX,
    ledger: 5150,
    createdAt: new Date('2026-12-20T08:30:00Z'),
    sourceAccount: PLATFORM,
    successful: true,
    roots: [{ source: 'manage_data', key: 'petad:v1:batch-42', root: ROOT }],
  },
};

describe('POST /verify/proof (E2E)', () => {
  let app: INestApplication;
  let ip = 0;
  const reader = {
    readTransaction: jest.fn((hash: string) =>
      Promise.resolve(chain[hash] ?? null),
    ),
  };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ANCHOR_CHAIN_READER)
      .useValue(reader)
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(app.get(HttpExceptionFilter));
    (
      app.getHttpAdapter().getInstance() as {
        set: (setting: string, value: unknown) => void;
      }
    ).set('trust proxy', 1);
    await app.init();

    app.get(ConfigService).set('stellar.publicKey', PLATFORM);
    app.get(ConfigService).set('stellar.network', 'testnet');
  });

  afterAll(async () => {
    await app.close();
  });

  function post(body: object) {
    ip += 1;
    return request(app.getHttpServer())
      .post('/verify/proof')
      .set('X-Forwarded-For', `10.90.0.${ip}`)
      .send(body);
  }

  const proofForE3 = {
    eventHash: e3,
    path: [{ hash: merkleNodeHash(l1, l2), position: 'left' }],
    merkleRoot: ROOT,
    txHash: TX,
    batchId: 'batch-42',
  };

  it('confirms an anchored event without authentication', async () => {
    const res = await post(proofForE3).expect(200);

    expect(res.body).toEqual({
      valid: true,
      anchoredAt: '2026-12-20T08:30:00.000Z',
      txHash: TX,
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${TX}`,
    });
  });

  it('verifies a leaf deeper in the tree', async () => {
    const res = await post({
      eventHash: e1,
      path: [
        { hash: l2, position: 'right' },
        { hash: l3, position: 'right' },
      ],
      txHash: TX,
    }).expect(200);
    expect((res.body as { valid: boolean }).valid).toBe(true);
  });

  it('returns valid=false for a tampered proof', async () => {
    const tamperedSibling = await post({
      ...proofForE3,
      merkleRoot: undefined,
      path: [{ hash: sha('forged sibling'), position: 'left' }],
    }).expect(200);
    expect(tamperedSibling.body).toEqual({
      valid: false,
      reason: 'ROOT_NOT_ANCHORED',
      anchoredAt: null,
      txHash: null,
      explorerUrl: null,
    });

    const tamperedEvent = await post({
      ...proofForE3,
      eventHash: sha('e3 (edited)'),
    }).expect(200);
    expect(tamperedEvent.body).toMatchObject({
      valid: false,
      reason: 'ROOT_MISMATCH',
    });

    const unknownTx = await post({
      ...proofForE3,
      txHash: sha('never submitted'),
    }).expect(200);
    expect(unknownTx.body).toMatchObject({
      valid: false,
      reason: 'TX_NOT_FOUND',
    });
  });

  it('never accepts event payloads', async () => {
    await post({ ...proofForE3, payload: { petId: 'p-1' } }).expect(400);
    await post({ ...proofForE3, event: { id: 'e3' } }).expect(400);
  });

  it('exposes no event data in its answers', async () => {
    const res = await post(proofForE3).expect(200);
    expect(Object.keys(res.body as object).sort()).toEqual([
      'anchoredAt',
      'explorerUrl',
      'txHash',
      'valid',
    ]);
  });

  it('rejects malformed hashes and mixed proofs', async () => {
    await post({ ...proofForE3, eventHash: 'not-a-hash' }).expect(400);
    await post({
      ...proofForE3,
      path: [{ hash: e1, position: 'up' }],
    }).expect(400);
    await post({ ...proofForE3, rootHash: ROOT }).expect(400);
  });

  it('still verifies trust proof bundles on the same route', async () => {
    const res = await post({
      version: 'trust-proof-v0',
      userId: 'u-1',
      algorithmVersion: 'trust-v1',
      score: 50,
      eventIds: [],
      proofs: [],
      rootHash: ROOT,
    }).expect(200);
    expect(res.body).toMatchObject({
      valid: false,
      reason: 'UNSUPPORTED_PROOF_VERSION',
    });
  });
});
