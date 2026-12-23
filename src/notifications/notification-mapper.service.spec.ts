import { Test, TestingModule } from '@nestjs/testing';
import { NotificationMapperService } from './notification-mapper.service';
import { PrismaService } from '../prisma/prisma.service';
import { EventBusService } from '../events/event-bus.service';

describe('NotificationMapperService', () => {
  let service: NotificationMapperService;
  let prisma: any;
  let eventBus: any;

  beforeEach(async () => {
    prisma = {
      adoption: {
        findUnique: jest.fn().mockResolvedValue({ adopterId: 'user-1', ownerId: 'user-2' }),
      },
      user: {
        findMany: jest.fn().mockResolvedValue([{ id: 'admin-1' }, { id: 'admin-2' }]),
      },
    };
    eventBus = {
      registerConsumer: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationMapperService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventBusService, useValue: eventBus },
      ],
    }).compile();

    service = module.get<NotificationMapperService>(NotificationMapperService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should resolve recipients correctly for adopter, owner and admins', async () => {
    const recipients = await service.resolveRecipients(
      ['adopter', 'owner', 'admins'],
      {
        eventId: 'evt-100',
        aggregateId: 'adopt-1',
        globalPosition: 1,
        eventType: 'ADOPTION_REQUESTED',
        payload: { adopterId: 'user-1', ownerId: 'user-2' },
      },
    );

    expect(recipients).toContain('user-1');
    expect(recipients).toContain('user-2');
    expect(recipients).toContain('admin-1');
    expect(recipients).toContain('admin-2');
  });
});
