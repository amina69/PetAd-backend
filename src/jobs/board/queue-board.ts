import { HttpException, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import {
  Router,
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Role } from '../../auth/enums/role.enum';
import { RevenueReportQueueService } from '../../payments/reports/revenue-report.queue.service';
import { WebhookQueueService } from '../../webhooks/webhook.queue.service';
import { QueueName } from '../queues/queue.config';
import { TypedQueueService } from '../queues/typed-queue.service';

export const QUEUE_BOARD_PATH = '/admin/queues-ui';
const COOKIE = 'petad_queue_board';

export function queueBoardEnabled(nodeEnv: string, flag: string | undefined) {
  return flag === undefined ? nodeEnv !== 'production' : flag === 'true';
}

export function queueBoardRouter(
  board: Router,
  secure: boolean,
  guard = new JwtAuthGuard(),
): Router {
  const router = Router();
  const cookie = {
    httpOnly: true,
    secure,
    sameSite: 'strict' as const,
    path: QUEUE_BOARD_PATH,
  };

  router.use(async (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    const sessionRequest = req.method === 'POST' && req.path === '/session';
    const auth = req.get('Authorization');
    if (!auth && !sessionRequest) {
      const jwt = (req.cookies as Record<string, string> | undefined)?.[COOKIE];
      if (jwt) req.headers.authorization = 'Bearer ' + jwt;
    }

    try {
      const context = new ExecutionContextHost([req, res, next]);
      context.setType('http');
      await guard.canActivate(context);
    } catch (error: unknown) {
      const status = error instanceof HttpException ? error.getStatus() : 500;
      res.status(status).json({ statusCode: status });
      return;
    }

    const user = req.user as { role?: string } | undefined;
    if (user?.role !== Role.ADMIN) {
      res.sendStatus(403);
      return;
    }
    if (sessionRequest) {
      const jwt = auth?.match(/^Bearer ([\w.-]+)$/i)?.[1];
      if (!jwt) {
        res.sendStatus(401);
        return;
      }
      res.cookie(COOKIE, jwt, { ...cookie, maxAge: 15 * 60 * 1000 });
      res.sendStatus(204);
      return;
    }
    // ADMIN is currently the highest role. No role has mutation rights here.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.sendStatus(405);
      return;
    }
    next();
  });

  router.use(board);
  return router;
}

export function mountQueueBoard(app: INestApplication) {
  const config = app.get(ConfigService);
  const env = config.get<string>('nodeEnv', 'development');
  if (!queueBoardEnabled(env, config.get<string>('ENABLE_QUEUE_BOARD'))) return;

  const typed = app.get(TypedQueueService);
  const queues = [
    ...Object.values(QueueName).map((name) => typed.getQueue(name)),
    app.get(WebhookQueueService).getQueueForMonitoring(),
    app.get(RevenueReportQueueService).getQueueForMonitoring(),
  ];

  const adapter = new ExpressAdapter();
  adapter.setBasePath(QUEUE_BOARD_PATH);
  createBullBoard({
    queues: queues.flatMap((queue) =>
      queue
        ? [
            new BullMQAdapter(
              queue as unknown as ConstructorParameters<
                typeof BullMQAdapter
              >[0],
              { readOnlyMode: true },
            ),
          ]
        : [],
    ),
    serverAdapter: adapter,
    options: { uiConfig: { boardTitle: 'PetAd Queue Dashboard' } },
  });
  app.use(
    QUEUE_BOARD_PATH,
    queueBoardRouter(adapter.getRouter() as Router, env === 'production'),
  );
}
