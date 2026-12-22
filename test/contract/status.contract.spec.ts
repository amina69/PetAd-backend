import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { StatusModule } from '../../src/status/status.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';

describe('Status Tracking Contract Tests', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const mockPrisma = {
    adoption: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'adpt-1',
        status: 'PENDING',
        updatedAt: new Date('2026-06-01T00:00:00.000Z'),
      }),
    },
    custody: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'cust-1',
        status: 'ACTIVE',
        updatedAt: new Date('2026-06-01T00:00:00.000Z'),
      }),
    },
    escrow: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'escr-1',
        status: 'FUNDED',
        updatedAt: new Date('2026-06-01T00:00:00.000Z'),
      }),
    },
    dispute: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'disp-1',
        status: 'OPEN',
        updatedAt: new Date('2026-06-01T00:00:00.000Z'),
      }),
    },
    document: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'doc-1',
        status: 'PENDING_VERIFICATION',
        updatedAt: new Date('2026-06-01T00:00:00.000Z'),
      }),
    },
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [StatusModule],
    })
      .overrideProvider(PrismaService)
      .useValue(mockPrisma)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = moduleFixture.get<PrismaService>(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns valid contract for ADOPTION', async () => {
    const res = await request(app.getHttpServer())
      .get('/status/ADOPTION/adpt-1')
      .expect(200);

    expect(res.body).toHaveProperty('current', 'PENDING');
    expect(res.body).toHaveProperty('steps');
    expect(res.body).toHaveProperty('nextActions');
    expect(res.body).toHaveProperty('updatedAt');
    expect(res.body).toHaveProperty('isTerminal', false);
    expect(res.headers).toHaveProperty('etag');
  });

  it('returns 304 on conditional request with matching ETag', async () => {
    const firstRes = await request(app.getHttpServer())
      .get('/status/ADOPTION/adpt-1')
      .expect(200);

    const etag = firstRes.headers['etag'];

    await request(app.getHttpServer())
      .get('/status/ADOPTION/adpt-1')
      .set('If-None-Match', etag)
      .expect(304);
  });

  it('returns valid contract for CUSTODY', async () => {
    const res = await request(app.getHttpServer())
      .get('/status/CUSTODY/cust-1')
      .expect(200);

    expect(res.body).toHaveProperty('current', 'ACTIVE');
    expect(res.body).toHaveProperty('isTerminal');
  });

  it('returns valid contract for ESCROW', async () => {
    const res = await request(app.getHttpServer())
      .get('/status/ESCROW/escr-1')
      .expect(200);

    expect(res.body).toHaveProperty('current', 'FUNDED');
    expect(res.body).toHaveProperty('isTerminal');
  });

  it('returns valid contract for DISPUTE', async () => {
    const res = await request(app.getHttpServer())
      .get('/status/DISPUTE/disp-1')
      .expect(200);

    expect(res.body).toHaveProperty('current', 'OPEN');
    expect(res.body).toHaveProperty('isTerminal');
  });

  it('returns valid contract for DOCUMENT', async () => {
    const res = await request(app.getHttpServer())
      .get('/status/DOCUMENT/doc-1')
      .expect(200);

    expect(res.body).toHaveProperty('current', 'PENDING_VERIFICATION');
    expect(res.body).toHaveProperty('isTerminal');
  });
});
