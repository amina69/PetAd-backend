import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { Role } from '../../src/auth/enums/role.enum';
import { describe, it, beforeAll, afterAll } from '@jest/globals';

describe('Admin Approvals API (E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let server: any;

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
    prisma = app.get(PrismaService);
    await app.init();
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  async function createUserWithRole(role: Role): Promise<{ token: string; email: string }> {
    const email = `approval_${role.toLowerCase()}_${suffix}_${Math.random().toString(36).slice(2, 6)}@example.com`;
    const password = 'StrongPass123';

    await request(server)
      .post('/auth/register')
      .send({ email, password, firstName: 'App', lastName: role })
      .expect(201);

    await prisma.user.update({
      where: { email },
      data: { role },
    });

    const login = await request(server)
      .post('/auth/login')
      .send({ email, password })
      .expect(201);

    return {
      token: login.body.access_token as string,
      email,
    };
  }

  it('forbids non-admins with 403', async () => {
    const regularUser = await createUserWithRole(Role.USER);

    await request(server)
      .get('/admin/approvals')
      .set('Authorization', `Bearer ${regularUser.token}`)
      .expect(403);

    await request(server)
      .get('/admin/approvals/counts')
      .set('Authorization', `Bearer ${regularUser.token}`)
      .expect(403);
  });

  it('allows admins and returns approvals queue with counts', async () => {
    const adminUser = await createUserWithRole(Role.ADMIN);

    const response = await request(server)
      .get('/admin/approvals')
      .query({ olderThanDays: 0, limit: 10, page: 1 })
      .set('Authorization', `Bearer ${adminUser.token}`)
      .expect(200);

    expect(response.body).toHaveProperty('data');
    expect(response.body).toHaveProperty('meta');

    const countsRes = await request(server)
      .get('/admin/approvals/counts')
      .set('Authorization', `Bearer ${adminUser.token}`)
      .expect(200);

    expect(countsRes.body).toHaveProperty('pending');
    expect(countsRes.body).toHaveProperty('total');
  });
});
