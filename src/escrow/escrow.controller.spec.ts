import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { App } from 'supertest/types';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { StellarGateway } from '../stellar/stellar.gateway';
import { FakeStellarGateway } from '../stellar/testing/fake-stellar.gateway';
import { EscrowController } from './escrow.controller';
import { EscrowViewService } from './escrow-view.service';

const ESCROW_ID = '5b1d2c4e-8f0a-4c3b-9d2e-1a2b3c4d5e6f';

const row = {
  id: ESCROW_ID,
  status: 'DISPUTED',
  amount: new Prisma.Decimal('42.5'),
  assetCode: 'XLM',
  assetIssuer: null,
  stellarPublicKey: 'ESCROW_placeholder',
  fundingTxHash: null,
  releaseTxHash: null,
  refundTxHash: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-02T00:00:00Z'),
  adoption: { id: 'adoption-1', adopterId: 'adopter', ownerId: 'owner' },
  custody: null,
  stellarSecretEncrypted: 'ENCRYPTED_SECRET_xyz',
  requiredSignatures: 2,
};

describe('EscrowController (HTTP)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [EscrowController],
      providers: [
        EscrowViewService,
        { provide: StellarGateway, useValue: new FakeStellarGateway() },
        {
          provide: PrismaService,
          useValue: {
            escrow: {
              findUnique: jest.fn(({ where }: { where: { id: string } }) =>
                Promise.resolve(where.id === ESCROW_ID ? row : null),
              ),
            },
            eventLog: { findMany: jest.fn().mockResolvedValue([]) },
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: ExecutionContext) => {
          const req = ctx
            .switchToHttp()
            .getRequest<{ headers: Record<string, string>; user: unknown }>();
          req.user = {
            userId: req.headers['x-test-user'],
            role: req.headers['x-test-role'] ?? 'USER',
          };
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  it('GET /escrow/:id returns the documented key set, without the secret', async () => {
    const res = await request(app.getHttpServer())
      .get(`/escrow/${ESCROW_ID}`)
      .set('x-test-user', 'adopter')
      .expect(200);

    expect(Object.keys(res.body as object).sort()).toEqual([
      'account',
      'agreement',
      'amount',
      'asset',
      'createdAt',
      'events',
      'id',
      'network',
      'status',
      'transactions',
      'updatedAt',
    ]);
    expect(res.text).not.toContain('stellarSecretEncrypted');
    expect(res.text).not.toContain('ENCRYPTED_SECRET_xyz');
    expect(res.text).not.toContain('requiredSignatures');
    expect(res.body).toMatchObject({ amount: '42.50', status: 'DISPUTED' });
  });

  it('GET /escrow/:id/status has the shape the escrow panel reads', async () => {
    const res = await request(app.getHttpServer())
      .get(`/escrow/${ESCROW_ID}/status`)
      .set('x-test-user', 'owner')
      .expect(200);

    expect(res.body).toEqual({
      id: ESCROW_ID,
      status: 'DISPUTED',
      updatedAt: '2026-01-02T00:00:00.000Z',
      onChain: null,
    });
  });

  it('a non-party gets the same 404 as for a missing escrow', async () => {
    const asStranger = await request(app.getHttpServer())
      .get(`/escrow/${ESCROW_ID}`)
      .set('x-test-user', 'stranger')
      .expect(404);
    const missing = await request(app.getHttpServer())
      .get('/escrow/00000000-0000-4000-8000-000000000000')
      .set('x-test-user', 'adopter')
      .expect(404);

    const shape = (body: Record<string, unknown>) => ({
      statusCode: body.statusCode,
      code: body.code,
      message: body.message,
    });
    expect(shape(asStranger.body as Record<string, unknown>)).toEqual(
      shape(missing.body as Record<string, unknown>),
    );
    expect(asStranger.body).toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
    });

    await request(app.getHttpServer())
      .get(`/escrow/${ESCROW_ID}/status`)
      .set('x-test-user', 'stranger')
      .expect(404);
  });

  it('an admin may read any escrow', async () => {
    await request(app.getHttpServer())
      .get(`/escrow/${ESCROW_ID}`)
      .set('x-test-user', 'someone-else')
      .set('x-test-role', 'ADMIN')
      .expect(200);
  });

  it('rejects an id that is not a UUID', async () => {
    await request(app.getHttpServer())
      .get('/escrow/not-a-uuid')
      .set('x-test-user', 'adopter')
      .expect(400);
  });

  it('rejects a refresh flag that is not a boolean', async () => {
    await request(app.getHttpServer())
      .get(`/escrow/${ESCROW_ID}/status?refresh=maybe`)
      .set('x-test-user', 'adopter')
      .expect(400);
  });
});
