import express, { Router } from 'express';
import request from 'supertest';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { JwtService } from '@nestjs/jwt';
import { Role } from '../../auth/enums/role.enum';
import {
  QUEUE_BOARD_PATH,
  queueBoardEnabled,
  queueBoardRouter,
} from './queue-board';

const secret = 'queue-board-local-test';
class TestStrategy extends PassportStrategy(Strategy) {
  constructor() {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-call
    super({
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: secret,
      ignoreExpiration: false,
    });
  }

  validate(payload: { role: Role }) {
    return { role: payload.role };
  }
}

describe('queue board HTTP boundary', () => {
  const jwt = new JwtService({ secret });
  let app: ReturnType<typeof express>;

  beforeAll(() => {
    // Register the same Passport strategy name that the production guard uses.
    new TestStrategy();
    app = express();
    app.use((req, _res, next) => {
      (req as express.Request & { cookies: Record<string, string> }).cookies =
        Object.fromEntries(
          (req.get('Cookie') ?? '')
            .split(';')
            .filter(Boolean)
            .map((cookie): [string, string] => {
              const [key, value] = cookie.trim().split('=');
              return [key, value ?? ''];
            }),
        );
      next();
    });
    const board = Router();
    board.get('/', (_req, res) => res.send('Queue dashboard'));
    board.get('/api/queues', (_req, res) => res.json({ queues: [] }));
    app.use(QUEUE_BOARD_PATH, queueBoardRouter(board, false));
  });

  it('defaults to disabled in production', () => {
    expect(queueBoardEnabled('production', undefined)).toBe(false);
    expect(queueBoardEnabled('production', 'false')).toBe(false);
    expect(queueBoardEnabled('production', 'true')).toBe(true);
    expect(queueBoardEnabled('development', undefined)).toBe(true);
  });

  it.each(['', '/api/queues', '/static/board.css'])(
    'requires authentication for %s',
    async (suffix) => {
      await request(app)
        .get(QUEUE_BOARD_PATH + suffix)
        .expect(401);
    },
  );

  it('rejects signed non-admin tokens and accepts admin tokens', async () => {
    await request(app)
      .get(QUEUE_BOARD_PATH)
      .auth(jwt.sign({ role: Role.USER }), { type: 'bearer' })
      .expect(403);
    await request(app)
      .get(QUEUE_BOARD_PATH)
      .auth(jwt.sign({ role: Role.ADMIN }), { type: 'bearer' })
      .expect(200);
  });

  it('supports same-origin browser requests without allowing dashboard writes', async () => {
    const browser = request.agent(app);
    const token = jwt.sign({ role: Role.ADMIN });
    await browser
      .post(QUEUE_BOARD_PATH + '/session')
      .auth(token, { type: 'bearer' })
      .expect(204);
    await browser.get(QUEUE_BOARD_PATH + '/api/queues').expect(200);
    await browser.post(QUEUE_BOARD_PATH + '/api/queues/clear').expect(405);
  });
});
