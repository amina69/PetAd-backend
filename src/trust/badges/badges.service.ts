import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';

const TRUSTED_ADOPTER = 'TRUSTED_ADOPTER';

export function qualifies(
  score: number,
  active: boolean,
  evidenceCount: number,
) {
  return active && score >= 80 && evidenceCount >= 3;
}

@Injectable()
export class BadgesService {
  constructor(private readonly prisma: PrismaService) {}

  async refresh(userId: string) {
    await this.prisma.$transaction(async (tx) => {
      const users = await tx.$queryRaw<
        Array<{ status: string; score: number }>
      >`
        SELECT status::text AS status, "trustScore" AS score FROM users WHERE id = ${userId} FOR UPDATE
      `;
      if (!users.length) return;
      const evidence = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT DISTINCT ON (a.id) e.id
        FROM adoptions a JOIN event_logs e
          ON e.entity_id = a.id AND e.entity_type = 'ADOPTION'
        WHERE a.adopter_id = ${userId} AND a.status = 'COMPLETED'
          AND e.event_type = 'ADOPTION_COMPLETED'
        ORDER BY a.id, e.created_at, e.id
      `;
      const ids = evidence.map(({ id }) => id).sort();
      const prior = await tx.$queryRaw<Array<{ ids: string[] }>>`
        SELECT supporting_event_ids AS ids FROM user_badges
        WHERE user_id = ${userId} AND badge_code = ${TRUSTED_ADOPTER}
      `;
      const awarded = qualifies(
        users[0].score,
        users[0].status === 'ACTIVE',
        ids.length,
      );
      if (awarded) {
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO user_badges (user_id, badge_code, supporting_event_ids)
          VALUES (${userId}, ${TRUSTED_ADOPTER}, ARRAY[${Prisma.join(ids)}]::text[])
          ON CONFLICT (user_id, badge_code) DO UPDATE
            SET supporting_event_ids = EXCLUDED.supporting_event_ids
        `);
      } else if (prior.length) {
        await tx.$executeRaw`
          DELETE FROM user_badges WHERE user_id = ${userId} AND badge_code = ${TRUSTED_ADOPTER}
        `;
      }
      if (awarded === Boolean(prior.length)) return;
      const type = awarded ? 'TRUST_BADGE_AWARDED' : 'TRUST_BADGE_REVOKED';
      const payload = JSON.stringify({
        badge: TRUSTED_ADOPTER,
        supportingEventIds: awarded ? ids : prior[0].ids,
      });
      await tx.$executeRaw`
        INSERT INTO event_logs (id, entity_type, entity_id, event_type, payload)
        VALUES (${randomUUID()}, 'USER', ${userId}, ${type}::"EventType", ${payload}::jsonb)
      `;
    });
  }

  async forProfile(userId: string) {
    return this.prisma.$queryRaw<
      Array<{ code: string; supportingEventIds: string[] }>
    >`
      SELECT badge_code AS code, supporting_event_ids AS "supportingEventIds"
      FROM user_badges WHERE user_id = ${userId} ORDER BY badge_code
    `;
  }
}
