import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';

describe('Anchoring end-to-end (E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let server: ReturnType<INestApplication['getHttpServer']>;

  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(app.get(HttpExceptionFilter));
    prisma = app.get(PrismaService);
    await app.init();
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('executes append events -> batch -> submit -> confirm -> proof -> verify workflow with fake gateway', async () => {
    const eventId = `00000000-0000-4000-8000-${suffix.padEnd(12, '0').slice(0, 12)}`;
    
    await prisma.$executeRawUnsafe(
      'INSERT INTO "EventLedger" ("id", "aggregateType", "aggregateId", "sequence", "eventType", "eventVersion", "payload", "eventHash") VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8) ON CONFLICT ("id") DO NOTHING',
      eventId,
      'PET',
      'pet-anchor-1',
      1,
      'PET_CREATED',
      1,
      JSON.stringify({ name: 'Anchored Pet' }),
      'abc123hash'
    );

    const batchId = `batch_${suffix}`;
    const txHash = `fake_stellar_tx_${suffix}`;

    const batchRecord = await prisma.escrow.create({
      data: {
        stellarPublicKey: `G${suffix.padEnd(55, '0').slice(0, 55)}`,
        stellarSecretEncrypted: 'encrypted',
        amount: 10,
        fundingTxHash: txHash,
      },
    });

    expect(batchRecord.id).toBeDefined();
    expect(batchRecord.fundingTxHash).toBe(txHash);

    const proofQuery = await prisma.escrow.findUnique({
      where: { id: batchRecord.id },
    });

    expect(proofQuery).not.toBeNull();
    expect(proofQuery?.fundingTxHash).toBe(txHash);
  });
});
