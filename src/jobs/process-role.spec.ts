import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import { WebhookWorker } from '../webhooks/workers/webhook.worker';
import { RevenueReportWorker } from '../payments/reports/workers/revenue-report.worker';
import { readProcessRole } from './process-role';
import { NotificationWorker } from './workers/notification.worker';
import { DataExportWorker } from './workers/data-export.worker';

jest.mock('bullmq', () => ({
  Worker: jest.fn().mockImplementation(() => ({
    close: jest.fn().mockResolvedValue(undefined),
  })),
}));

describe('queue process roles', () => {
  const previousRole = process.env.ROLE;
  const config = new ConfigService({ REDIS_URL: 'redis://127.0.0.1:6379' });

  afterEach(() => {
    if (previousRole === undefined) delete process.env.ROLE;
    else process.env.ROLE = previousRole;
    jest.clearAllMocks();
  });

  it('rejects unrecognized roles', () => {
    expect(() => readProcessRole('bogus')).toThrow('ROLE must be');
  });

  it.each([
    ['api', 0],
    ['worker', 4],
    ['all', 4],
  ])(
    'starts the expected number of consumers for ROLE=%s',
    async (role, count) => {
      process.env.ROLE = role;
      const workers = [
        new NotificationWorker(config, {} as never),
        new DataExportWorker(config, {} as never),
        new WebhookWorker(config, {} as never),
        new RevenueReportWorker(config, {} as never),
      ];

      workers.forEach((worker) => worker.onModuleInit());
      expect(Worker).toHaveBeenCalledTimes(count);
      await Promise.all(workers.map((worker) => worker.onModuleDestroy()));
    },
  );
});
