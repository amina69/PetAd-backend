import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { MetricsService } from '../../metrics/metrics.service';
import {
  DATA_EXPORT_QUEUE_NAME,
  getQueuePrefix,
  NOTIFICATION_QUEUE_NAME,
  REVENUE_REPORT_QUEUE_NAME,
  WEBHOOK_QUEUE_NAME,
} from '../queues/queue.config';

const states = ['waiting', 'active', 'failed', 'delayed', 'completed'] as const;
type AlertKind = 'stuck_jobs' | 'growing_backlog';
type Timing = { processedOn?: number; finishedOn?: number };

export function processingP95(jobs: Timing[]): number {
  const durations = jobs
    .flatMap(({ processedOn, finishedOn }) =>
      processedOn !== undefined &&
      finishedOn !== undefined &&
      finishedOn >= processedOn
        ? [(finishedOn - processedOn) / 1000]
        : [],
    )
    .sort((a, b) => a - b);
  return durations[Math.ceil(durations.length * 0.95) - 1] ?? 0;
}

@Injectable()
export class QueueMonitorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueueMonitorService.name);
  private readonly queues: Queue[] = [];
  private readonly backlog = new Map<string, number>();
  private readonly lastAlert = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(
    private readonly config: ConfigService,
    private readonly metrics: MetricsService,
  ) {}

  onModuleInit(): void {
    const url = this.config.get<string>('REDIS_URL');
    if (!url || this.config.get('NODE_ENV') === 'test') return;
    const connection = {
      url,
      commandTimeout: 3000,
      connectTimeout: 3000,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
    };
    const prefix = getQueuePrefix(this.config);
    for (const [name, queuePrefix] of [
      [NOTIFICATION_QUEUE_NAME, prefix],
      [DATA_EXPORT_QUEUE_NAME, prefix],
      [WEBHOOK_QUEUE_NAME, 'bull'],
      [REVENUE_REPORT_QUEUE_NAME, 'bull'],
    ]) {
      const queue = new Queue(name, {
        prefix: queuePrefix,
        connection,
        skipWaitingForReady: true,
        skipVersionCheck: true,
      });
      queue.on('error', () => {});
      this.queues.push(queue);
    }
    const tick = () => {
      if (!this.running) {
        this.running = this.poll().finally(() => {
          this.running = undefined;
        });
      }
    };
    tick();
    this.timer = setInterval(
      tick,
      this.positive('QUEUE_MONITOR_INTERVAL_MS', 15000),
    );
    this.timer.unref();
  }

  private async poll(): Promise<void> {
    const results = await Promise.allSettled(
      this.queues.map((queue) => this.sample(queue)),
    );
    if (results.some(({ status }) => status === 'rejected')) {
      this.logger.warn('Could not refresh one or more queue snapshots');
    }
  }

  async sample(
    queue: Pick<Queue, 'name' | 'getJobCounts' | 'getActive' | 'getCompleted'>,
    now = Date.now(),
  ): Promise<void> {
    const [counts, active, completed] = await Promise.all([
      queue.getJobCounts(...states),
      queue.getActive(0, 499),
      queue.getCompleted(0, 99),
    ]);
    const expectedKey = queue.name.toUpperCase().replace(/[^A-Z0-9]/g, '_');
    const expected = this.positive(
      `QUEUE_EXPECTED_MS_${expectedKey}`,
      queue.name === String(DATA_EXPORT_QUEUE_NAME) ? 60000 : 30000,
    );
    const stuck = active.filter(
      (job) =>
        job.processedOn !== undefined &&
        now - job.processedOn >=
          expected * this.positive('QUEUE_STUCK_MULTIPLIER', 3),
    ).length;
    this.metrics.setQueueStats(queue.name, counts);
    this.metrics.queueProcessingP95.set(
      { queue: queue.name },
      processingP95(completed),
    );
    this.metrics.queueStuck.set({ queue: queue.name }, stuck);

    const waiting = counts.waiting ?? 0;
    const previous = this.backlog.get(queue.name);
    this.backlog.set(queue.name, waiting);
    const growing =
      previous !== undefined &&
      waiting >= this.positive('QUEUE_BACKLOG_THRESHOLD', 50) &&
      waiting > previous;

    await Promise.all([
      this.alert(queue.name, 'stuck_jobs', stuck, now),
      this.alert(queue.name, 'growing_backlog', growing ? waiting : 0, now),
    ]);
  }

  private positive(key: string, fallback: number): number {
    const value = Number(this.config.get(key));
    return Number.isSafeInteger(value) && value > 0 ? value : fallback;
  }

  private async alert(
    queue: string,
    kind: AlertKind,
    count: number,
    now: number,
  ): Promise<void> {
    if (!count) return;
    const key = `${queue}:${kind}`;
    const last = this.lastAlert.get(key);
    if (
      last !== undefined &&
      now - last < this.positive('QUEUE_ALERT_COOLDOWN_MS', 300000)
    )
      return;
    this.lastAlert.set(key, now);
    const payload = { queue, kind, count };
    this.logger.warn(JSON.stringify(payload));
    const endpoint = this.config.get<string>('QUEUE_ALERT_WEBHOOK_URL');
    if (!endpoint) return;
    try {
      const url = new URL(endpoint);
      if (url.protocol !== 'https:') throw new Error('HTTPS required');
      const response = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error('Alert delivery failed');
    } catch {
      this.logger.warn('Queue alert webhook delivery failed');
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
    await Promise.allSettled(this.queues.map((queue) => queue.close()));
  }
}
