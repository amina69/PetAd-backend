import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import * as jwt from 'jsonwebtoken';

describe('DisputesController (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  let user1Token: string;
  let user2Token: string;
  let user1Id: string;
  let user2Id: string;
  let adoptionId: string;
  let escrowId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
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
    await app.init();

    prisma = app.get<PrismaService>(PrismaService);

    const secret = process.env.JWT_SECRET || 'test-super-secret-jwt-key-for-ci-pipeline';

    // Create test users, pet, escrow, and adoption
    const u1 = await prisma.user.create({
      data: {
        email: `filer-${Date.now()}@test.com`,
        passwordHash: 'hash',
        status: 'ACTIVE',
      },
    });
    user1Id = u1.id;
    user1Token = jwt.sign({ sub: user1Id, userId: user1Id, email: u1.email, role: 'USER' }, secret);

    const u2 = await prisma.user.create({
      data: {
        email: `counterparty-${Date.now()}@test.com`,
        passwordHash: 'hash',
        status: 'ACTIVE',
      },
    });
    user2Id = u2.id;
    user2Token = jwt.sign({ sub: user2Id, userId: user2Id, email: u2.email, role: 'USER' }, secret);

    const pet = await prisma.pet.create({
      data: {
        name: 'DisputePet',
        species: 'DOG',
        status: 'PENDING',
      },
    });

    const escrow = await prisma.escrow.create({
      data: {
        stellarPublicKey: 'pub-key',
        stellarSecretEncrypted: 'sec-key',
        amount: 100,
        status: 'FUNDED',
      },
    });
    escrowId = escrow.id;

    const adoption = await prisma.adoption.create({
      data: {
        petId: pet.id,
        adopterId: user1Id,
        ownerId: user2Id,
        status: 'ESCROW_FUNDED',
        escrowId: escrow.id,
      },
    });
    adoptionId = adoption.id;
  });

  afterAll(async () => {
    await prisma.dispute.deleteMany({});
    await prisma.adoption.deleteMany({});
    await prisma.escrow.deleteMany({});
    await prisma.pet.deleteMany({});
    await prisma.user.deleteMany({});
    await app.close();
  });

  it('returns 404 if non-party attempts to open a dispute', async () => {
    // Create a third user who is not a party
    const secret = process.env.JWT_SECRET || 'test-super-secret-jwt-key-for-ci-pipeline';
    const u3 = await prisma.user.create({
      data: {
        email: `outsider-${Date.now()}@test.com`,
        passwordHash: 'hash',
        status: 'ACTIVE',
      },
    });
    const user3Token = jwt.sign({ sub: u3.id, userId: u3.id, email: u3.email, role: 'USER' }, secret);

    const res = await request(app.getHttpServer())
      .post('/disputes')
      .set('Authorization', `Bearer ${user3Token}`)
      .send({
        entity: adoptionId,
        reason: 'Invalid delivery',
        description: 'This is a detailed description of at least fifty characters explaining why the dispute is being opened.',
      });

    expect(res.status).toBe(404);
  });

  it('successfully opens a dispute, sets escrow to DISPUTED, and rejects duplicate open dispute with 409', async () => {
    const payload = {
      entity: adoptionId,
      reason: 'Pet not received',
      description: 'This is a sufficiently long description explaining the exact nature of the problem with more than fifty characters.',
      attachmentIds: ['doc-abc'],
    };

    const res = await request(app.getHttpServer())
      .post('/disputes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send(payload);

    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('id');
    expect(res.body.status).toBe('OPEN');

    // Verify escrow flipped to DISPUTED
    const updatedEscrow = await prisma.escrow.findUnique({
      where: { id: escrowId },
    });
    expect(updatedEscrow?.status).toBe('DISPUTED');

    // Attempt duplicate open dispute
    const dupRes = await request(app.getHttpServer())
      .post('/disputes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send(payload);

    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error || dupRes.body.message).toContain('DISPUTE_ALREADY_OPEN');
  });
});
