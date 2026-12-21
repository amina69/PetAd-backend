import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { MetricsService } from '../../metrics/metrics.service';
import { processingP95, QueueMonitorService } from './queue-monitor.service';

describe('queue monitoring', () => {
  afterEach(() => jest.restoreAllMocks());

  it('uses the nearest-rank p95 and handles unavailable history', () => {
    expect(
      processingP95(
        Array.from({ length: 20 }, (_, index) => ({
          processedOn: 100,
          finishedOn: 100 + 1000 * (index + 1),
        })),
      ),
    ).toBe(19);
    expect(processingP95([{}, { processedOn: 2, finishedOn: 1 }])).toBe(0);
  });

  it('detects a hung job on the next sample and exports bounded per-queue gauges', async () => {
    const logger = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const fetcher = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }));
    const metrics = new MetricsService();
    const monitor = new QueueMonitorService(
      new ConfigService({
        QUEUE_EXPECTED_MS_NOTIFICATIONS: 10,
        QUEUE_STUCK_MULTIPLIER: 3,
        QUEUE_BACKLOG_THRESHOLD: 5,
        QUEUE_ALERT_WEBHOOK_URL: 'https://alerts.example.test/job-monitor',
      }),
      metrics,
    );
    const queue = {
      name: 'notifications',
      getJobCounts: jest
        .fn<Promise<Record<string, number>>, []>()
        .mockResolvedValueOnce({ waiting: 4 })
        .mockResolvedValue({ waiting: 7, active: 1, failed: 2, delayed: 3 }),
      getActive: jest
        .fn()
        .mockResolvedValue([{ id: 'secret-id', processedOn: 100 }]),
      getCompleted: jest
        .fn()
        .mockResolvedValue([{ processedOn: 10, finishedOn: 210 }]),
    };
    const source = queue as unknown as Pick<
      Queue,
      'name' | 'getJobCounts' | 'getActive' | 'getCompleted'
    >;

    await monitor.sample(source, 129);
    expect(logger).not.toHaveBeenCalled();
    await monitor.sample(source, 130);
    await monitor.sample(source, 140);
    expect(logger).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({
        body: '{"queue":"notifications","kind":"stuck_jobs","count":1}',
      }),
    );
    const output = await metrics.registry.metrics();
    expect(output).toContain('petad_queue_stuck_jobs{queue="notifications"} 1');
    expect(output).toContain(
      'petad_queue_processing_duration_p95_seconds{queue="notifications"} 0.2',
    );
    expect(output).toContain(
      'petad_queue_jobs{queue="notifications",state="failed"} 2',
    );
    expect(output).not.toContain('secret-id');
  });
});
