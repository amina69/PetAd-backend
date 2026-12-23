import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { AdoptionStatus, EscrowStatus, UserRole } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { CloudinaryService } from '../../src/cloudinary/cloudinary.service';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';
import { DocumentLinkSigningService } from '../../src/documents/document-link-signing.service';

process.env.JWT_SECRET =
  process.env.JWT_SECRET ?? 'test-super-secret-jwt-key-for-ci-pipeline';

const PDF = Buffer.from('%PDF-1.7\n% e2e document\n');

interface ErrorBody {
  code?: string;
}

describe('Documents: list, get, delete and signed downloads (E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let links: DocumentLinkSigningService;
  const cloudinary = {
    downloadDocument: jest.fn().mockResolvedValue(PDF),
    uploadDocument: jest.fn(),
    uploadImage: jest.fn(),
    uploadAvatar: jest.fn(),
    destroyAsset: jest.fn().mockResolvedValue(true),
  };

  const userIds: string[] = [];
  const petIds: string[] = [];
  const adoptionIds: string[] = [];
  const escrowIds: string[] = [];
  let ip = 0;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(CloudinaryService)
      .useValue(cloudinary)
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

    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
    links = app.get(DocumentLinkSigningService);
  });

  afterAll(async () => {
    await prisma.document.deleteMany({
      where: { adoptionId: { in: adoptionIds } },
    });
    await prisma.eventLog.deleteMany({
      where: { entityId: { in: adoptionIds } },
    });
    await prisma.adoption.deleteMany({ where: { id: { in: adoptionIds } } });
    await prisma.escrow.deleteMany({ where: { id: { in: escrowIds } } });
    await prisma.pet.deleteMany({ where: { id: { in: petIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  async function createUser(role: UserRole = UserRole.USER) {
    const user = await prisma.user.create({
      data: { email: `docs-e2e-${randomUUID()}@example.com`, role },
    });
    userIds.push(user.id);
    const token = await jwt.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role,
    });
    return { user, token };
  }

  function as(token: string) {
    ip += 1;
    return {
      Authorization: `Bearer ${token}`,
      'X-Forwarded-For': `10.77.${Math.floor(ip / 250)}.${ip % 250}`,
    };
  }

  /** Strip the API prefix: the e2e app is mounted without it. */
  function path(url: string) {
    return url.replace(/^\/api\/v1/, '');
  }

  async function adoptionWithDocument(
    status: AdoptionStatus,
    escrowStatus?: EscrowStatus,
  ) {
    const owner = await createUser(UserRole.SHELTER);
    const adopter = await createUser();
    const pet = await prisma.pet.create({
      data: { name: 'Doc Dog', species: 'DOG', currentOwnerId: owner.user.id },
    });
    petIds.push(pet.id);
    let escrowId: string | undefined;
    if (escrowStatus) {
      const escrow = await prisma.escrow.create({
        data: {
          stellarPublicKey: `G${randomUUID().replace(/-/g, '').toUpperCase()}`,
          stellarSecretEncrypted: 'encrypted',
          amount: 10,
          status: escrowStatus,
        },
      });
      escrowIds.push(escrow.id);
      escrowId = escrow.id;
    }
    const adoption = await prisma.adoption.create({
      data: {
        petId: pet.id,
        adopterId: adopter.user.id,
        ownerId: owner.user.id,
        status,
        escrowId,
      },
    });
    adoptionIds.push(adoption.id);
    const document = await prisma.document.create({
      data: {
        fileName: 'home-check.pdf',
        fileUrl: `https://res.cloudinary.com/demo/raw/upload/${randomUUID()}`,
        publicId: `adoptions/${adoption.id}/home-check`,
        mimeType: 'application/pdf',
        size: PDF.length,
        uploadedById: adopter.user.id,
        adoptionId: adoption.id,
      },
    });
    return { owner, adopter, adoption, document };
  }

  it('lists and reads documents for the parties only, without storage URLs', async () => {
    const { owner, adopter, adoption, document } = await adoptionWithDocument(
      AdoptionStatus.COMPLETED,
    );
    const outsider = await createUser();

    for (const party of [adopter, owner]) {
      const list = await request(app.getHttpServer())
        .get('/documents')
        .query({ entityType: 'ADOPTION', entityId: adoption.id })
        .set(as(party.token))
        .expect(200);
      const rows = list.body as Array<Record<string, unknown>>;
      expect(rows.map((row) => row.id)).toEqual([document.id]);
      expect(rows[0]).not.toHaveProperty('fileUrl');
      expect(rows[0]).not.toHaveProperty('publicId');
    }

    await request(app.getHttpServer())
      .get('/documents')
      .query({ entityType: 'ADOPTION', entityId: adoption.id })
      .set(as(outsider.token))
      .expect(404);
    await request(app.getHttpServer())
      .get('/documents')
      .query({ entityType: 'PET', entityId: adoption.id })
      .set(as(adopter.token))
      .expect(400);

    const one = await request(app.getHttpServer())
      .get(`/documents/${document.id}`)
      .set(as(owner.token))
      .expect(200);
    expect(one.body).toMatchObject({ id: document.id });
    expect(one.body).not.toHaveProperty('fileUrl');

    await request(app.getHttpServer())
      .get(`/documents/${document.id}`)
      .set(as(outsider.token))
      .expect(404);
  });

  it('issues a fresh short-lived link per request that streams the file', async () => {
    const { adopter, document } = await adoptionWithDocument(
      AdoptionStatus.COMPLETED,
    );

    const first = await request(app.getHttpServer())
      .get(`/documents/${document.id}/download-url`)
      .set(as(adopter.token))
      .expect(200)
      .expect('Cache-Control', 'no-store');
    const second = await request(app.getHttpServer())
      .get(`/documents/${document.id}/download-url`)
      .set(as(adopter.token))
      .expect(200);
    const link = first.body as { url: string; expiresAt: string };
    expect(link.url).not.toBe((second.body as { url: string }).url);
    const ttl = (Date.parse(link.expiresAt) - Date.now()) / 1000;
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(300);

    const file = await request(app.getHttpServer())
      .get(path(link.url))
      .set('X-Forwarded-For', '10.78.0.1')
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200)
      .expect('Content-Type', /application\/pdf/)
      .expect('Cache-Control', 'no-store');
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
  });

  it('refuses an expired link (410) and a tampered one (401)', async () => {
    const { adopter, document } = await adoptionWithDocument(
      AdoptionStatus.COMPLETED,
    );

    // Minted five minutes ago with the configured TTL (at most 300 s).
    const { token } = links.sign(
      document.id,
      adopter.user.id,
      Date.now() - 301_000,
    );
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const expired = await request(app.getHttpServer())
        .get(`/documents/download/${token}`)
        .set('X-Forwarded-For', `10.79.0.${attempt + 1}`)
        .expect(410);
      expect((expired.body as ErrorBody).code).toBe('DOCUMENT_LINK_EXPIRED');
    }

    const fresh = links.sign(document.id, adopter.user.id).token;
    const tampered = `${fresh.slice(0, -2)}xx`;
    const invalid = await request(app.getHttpServer())
      .get(`/documents/download/${tampered}`)
      .set('X-Forwarded-For', '10.79.0.9')
      .expect(401);
    expect((invalid.body as ErrorBody).code).toBe('DOCUMENT_LINK_INVALID');
  });

  it('blocks deletion while the application is in review (409)', async () => {
    const { adopter, document } = await adoptionWithDocument(
      AdoptionStatus.PENDING,
    );

    const res = await request(app.getHttpServer())
      .delete(`/documents/${document.id}`)
      .set(as(adopter.token))
      .expect(409);
    expect((res.body as ErrorBody).code).toBe('DOCUMENT_UNDER_REVIEW');
  });

  it('blocks deletion of a document attached to an open dispute (409)', async () => {
    const { adopter, document } = await adoptionWithDocument(
      AdoptionStatus.ESCROW_FUNDED,
      EscrowStatus.DISPUTED,
    );

    const res = await request(app.getHttpServer())
      .delete(`/documents/${document.id}`)
      .set(as(adopter.token))
      .expect(409);
    expect((res.body as ErrorBody).code).toBe('DOCUMENT_UNDER_DISPUTE');
    const stored = await prisma.document.findUniqueOrThrow({
      where: { id: document.id },
    });
    expect(stored.deletedAt).toBeNull();
  });

  it('soft deletes for the uploader; the document then disappears everywhere', async () => {
    const { owner, adopter, adoption, document } = await adoptionWithDocument(
      AdoptionStatus.COMPLETED,
      EscrowStatus.RELEASED,
    );
    const link = await request(app.getHttpServer())
      .get(`/documents/${document.id}/download-url`)
      .set(as(adopter.token))
      .expect(200);

    // The other party may read but not delete.
    await request(app.getHttpServer())
      .delete(`/documents/${document.id}`)
      .set(as(owner.token))
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/documents/${document.id}`)
      .set(as(adopter.token))
      .expect(200);

    const stored = await prisma.document.findUniqueOrThrow({
      where: { id: document.id },
    });
    expect(stored.deletedAt).not.toBeNull();
    expect(stored.deletedById).toBe(adopter.user.id);

    await request(app.getHttpServer())
      .get(`/documents/${document.id}`)
      .set(as(adopter.token))
      .expect(404);
    const list = await request(app.getHttpServer())
      .get('/documents')
      .query({ entityType: 'ADOPTION', entityId: adoption.id })
      .set(as(adopter.token))
      .expect(200);
    expect(list.body).toEqual([]);
    await request(app.getHttpServer())
      .get(path((link.body as { url: string }).url))
      .set('X-Forwarded-For', '10.80.0.1')
      .expect(404);
  });
});
