import { NestFactory } from '@nestjs/core';
import { config } from 'dotenv';
import { rm, writeFile } from 'node:fs/promises';
import { WorkerRuntimeModule } from './jobs/worker-runtime.module';
import { NotificationWorker } from './jobs/workers/notification.worker';
import { DataExportWorker } from './jobs/workers/data-export.worker';
import { WebhookWorker } from './webhooks/workers/webhook.worker';
import { RevenueReportWorker } from './payments/reports/workers/revenue-report.worker';
import { readProcessRole } from './jobs/process-role';

const heartbeat = '/tmp/petad-worker-heartbeat';

async function bootstrap(): Promise<void> {
  config();
  process.env.ROLE ??= 'worker';
  if (readProcessRole() !== 'worker') {
    throw new Error('The standalone worker requires ROLE=worker.');
  }
  if (!process.env.REDIS_URL || !process.env.DATABASE_URL) {
    throw new Error('The worker requires REDIS_URL and DATABASE_URL.');
  }

  await rm(heartbeat, { force: true });
  const app = await NestFactory.createApplicationContext(WorkerRuntimeModule);
  const workers = [
    app.get(NotificationWorker),
    app.get(DataExportWorker),
    app.get(WebhookWorker),
    app.get(RevenueReportWorker),
  ];

  let shuttingDown = false;
  let probing = false;
  const probe = async () => {
    if (shuttingDown || probing) return;
    probing = true;
    try {
      const ready = await Promise.all(
        workers.map((worker) => worker.isHealthy()),
      );
      if (!shuttingDown && ready.every(Boolean)) await writeFile(heartbeat, '');
    } catch {
      // Let the heartbeat expire while a queue cannot reach Redis.
    } finally {
      probing = false;
    }
  };
  const interval = setInterval(() => void probe(), 5000);

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(interval);
    await rm(heartbeat, { force: true });
    await Promise.allSettled(workers.map((worker) => worker.onModuleDestroy()));
    await app.close();
  };
  const stop = () => {
    void shutdown().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  void probe();
}

void bootstrap().catch((error: unknown) => {
  // Config/connection failures may include credentials; do not echo them.
  if (error instanceof Error && error.message.startsWith('The ')) {
    console.error(error.message);
  } else {
    console.error('PetAd worker failed to initialize.');
  }
  process.exit(1);
});
