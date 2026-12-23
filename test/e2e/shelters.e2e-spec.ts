import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';
import { NotificationQueueService } from '../../src/jobs/services/notification-queue.service';

process.env.JWT_SECRET =
  process.env.JWT_SECRET ?? 'test-super-secret-jwt-key-for-ci-pipeline';

interface ErrorBody {
  statusCode: number;
  code?: string;
}

interface ShelterBody {
  id: string;
  userId: string;
  verificationStatus: string;
  rejectionReason: string | null;
  registrationNumber: string;
}

describe('Shelter onboarding and verification (E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  const notifications = { enqueueSendTransactionalEmail: jest.fn() };
  const createdUserIds: string[] = [];
  let ipCounter = 0;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(NotificationQueueService)
      .useValue(notifications)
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
  });

  afterAll(async () => {
    await prisma.pet.deleteMany({
      where: { currentOwnerId: { in: createdUserIds } },
    });
    await prisma.eventLog.deleteMany({
      where: { entityId: { in: createdUserIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await app.close();
  });

  function unique(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  async function createUser(role: UserRole = UserRole.USER) {
    const user = await prisma.user.create({
      data: {
        email: `${unique('shelter-e2e')}@example.com`,
        firstName: 'Shel',
        lastName: 'Ter',
        role,
      },
    });
    createdUserIds.push(user.id);
    const token = await jwt.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role,
    });
    return { user, token };
  }

  function as(token: string) {
    ipCounter += 1;
    return {
      Authorization: `Bearer ${token}`,
      'X-Forwarded-For': `10.42.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`,
    };
  }

  function application(registrationNumber = unique('RC')) {
    return {
      orgName: 'Happy Paws Rescue',
      registrationNumber,
      address: '12 Shelter Road, Lagos',
      phone: '+2348012345678',
    };
  }

  const pet = { name: 'Biscuit', species: 'DOG' };

  it('blocks an unverified shelter from creating or editing pets', async () => {
    const { user, token } = await createUser(UserRole.SHELTER);

    // No application at all.
    const noProfile = await request(app.getHttpServer())
      .post('/pets')
      .set(as(token))
      .send(pet)
      .expect(403);
    expect((noProfile.body as ErrorBody).code).toBe('SHELTER_NOT_VERIFIED');

    // A pending application is still not enough.
    await request(app.getHttpServer())
      .post('/shelters/apply')
      .set(as(token))
      .send(application())
      .expect(201);
    const pending = await request(app.getHttpServer())
      .post('/pets')
      .set(as(token))
      .send(pet)
      .expect(403);
    expect((pending.body as ErrorBody).code).toBe('SHELTER_NOT_VERIFIED');

    const existing = await prisma.pet.create({
      data: { name: 'Legacy', species: 'CAT', currentOwnerId: user.id },
    });
    const edit = await request(app.getHttpServer())
      .patch(`/pets/${existing.id}`)
      .set(as(token))
      .send({ name: 'Renamed' })
      .expect(403);
    expect((edit.body as ErrorBody).code).toBe('SHELTER_NOT_VERIFIED');
  });

  it('verifies an applicant: role, event, notification, badge and listing rights', async () => {
    const { user, token } = await createUser(UserRole.USER);
    const { token: adminToken } = await createUser(UserRole.ADMIN);

    const applied = await request(app.getHttpServer())
      .post('/shelters/apply')
      .set(as(token))
      .send(application('rc 77  0011'))
      .expect(201);
    const profile = applied.body as ShelterBody;
    expect(profile.verificationStatus).toBe('PENDING');
    expect(profile.registrationNumber).toBe('RC 77 0011');

    const again = await request(app.getHttpServer())
      .post('/shelters/apply')
      .set(as(token))
      .send(application())
      .expect(409);
    expect((again.body as ErrorBody).code).toBe('SHELTER_APPLICATION_PENDING');

    // Only admins review.
    await request(app.getHttpServer())
      .patch(`/shelters/${profile.id}/verify`)
      .set(as(token))
      .expect(403);

    const queue = await request(app.getHttpServer())
      .get('/shelters')
      .query({ status: 'PENDING', limit: 100 })
      .set(as(adminToken))
      .expect(200);
    expect(
      (queue.body as { data: ShelterBody[] }).data.map((row) => row.id),
    ).toContain(profile.id);

    notifications.enqueueSendTransactionalEmail.mockClear();
    const verified = await request(app.getHttpServer())
      .patch(`/shelters/${profile.id}/verify`)
      .set(as(adminToken))
      .expect(200);
    expect((verified.body as ShelterBody).verificationStatus).toBe('VERIFIED');

    const promoted = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(promoted.role).toBe('SHELTER');

    const event = await prisma.eventLog.findFirst({
      where: { entityId: user.id, eventType: 'SHELTER_VERIFIED' },
    });
    expect(event?.payload).toEqual({
      shelterProfileId: profile.id,
      subjectId: user.id,
    });
    expect(notifications.enqueueSendTransactionalEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        dto: expect.objectContaining({ to: user.email }) as unknown,
      }),
    );

    await request(app.getHttpServer())
      .patch(`/shelters/${profile.id}/verify`)
      .set(as(adminToken))
      .expect(409)
      .expect((res) =>
        expect((res.body as ErrorBody).code).toBe(
          'SHELTER_APPLICATION_NOT_PENDING',
        ),
      );

    // The same token works: roles are re-read from the database per request.
    const created = await request(app.getHttpServer())
      .post('/pets')
      .set(as(token))
      .send(pet)
      .expect(201);
    const petId = (created.body as { id: string }).id;

    const listing = await request(app.getHttpServer())
      .get(`/pets/${petId}`)
      .expect(200);
    expect((listing.body as { verifiedShelter: boolean }).verifiedShelter).toBe(
      true,
    );

    const publicProfile = await request(app.getHttpServer())
      .get(`/users/${user.id}/public`)
      .set('X-Forwarded-For', '10.43.0.1')
      .expect(200);
    expect(
      (publicProfile.body as { verifiedBadges: string[] }).verifiedBadges,
    ).toContain('VERIFIED_SHELTER');
  });

  it('rejects with a reason and accepts a corrected resubmission', async () => {
    const { user, token } = await createUser(UserRole.USER);
    const { token: adminToken } = await createUser(UserRole.ADMIN);

    const applied = await request(app.getHttpServer())
      .post('/shelters/apply')
      .set(as(token))
      .send(application())
      .expect(201);
    const { id } = applied.body as ShelterBody;

    await request(app.getHttpServer())
      .patch(`/shelters/${id}/reject`)
      .set(as(adminToken))
      .send({})
      .expect(400);

    const rejected = await request(app.getHttpServer())
      .patch(`/shelters/${id}/reject`)
      .set(as(adminToken))
      .send({ reason: 'Registration number does not match' })
      .expect(200);
    expect(rejected.body as ShelterBody).toMatchObject({
      verificationStatus: 'REJECTED',
      rejectionReason: 'Registration number does not match',
    });
    await expect(
      prisma.eventLog.count({
        where: { entityId: user.id, eventType: 'SHELTER_REJECTED' },
      }),
    ).resolves.toBe(1);
    const stillUser = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(stillUser.role).toBe('USER');

    const resubmitted = await request(app.getHttpServer())
      .post('/shelters/apply')
      .set(as(token))
      .send(application())
      .expect(201);
    expect(resubmitted.body as ShelterBody).toMatchObject({
      id,
      verificationStatus: 'PENDING',
      rejectionReason: null,
    });

    const mine = await request(app.getHttpServer())
      .get('/shelters/me')
      .set(as(token))
      .expect(200);
    expect((mine.body as ShelterBody).verificationStatus).toBe('PENDING');
  });

  it('refuses a registration number another shelter already uses', async () => {
    const registrationNumber = unique('DUP');
    const first = await createUser(UserRole.USER);
    const second = await createUser(UserRole.USER);

    await request(app.getHttpServer())
      .post('/shelters/apply')
      .set(as(first.token))
      .send(application(registrationNumber))
      .expect(201);

    const clash = await request(app.getHttpServer())
      .post('/shelters/apply')
      .set(as(second.token))
      .send(application(registrationNumber.toLowerCase()))
      .expect(409);
    expect((clash.body as ErrorBody).code).toBe(
      'SHELTER_REGISTRATION_NUMBER_TAKEN',
    );
  });
});
