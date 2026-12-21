import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CurrentUserPayload } from '../auth/decorators/current-user.decorator';
import { Role } from '../auth/enums/role.enum';
import { PrismaService } from '../prisma/prisma.service';

const MIN_SAMPLE = 5;
const METRICS = [
  'listings',
  'timeToAdoptionHours',
  'approvalResponseHours',
  'disputeRate',
  'averageRating',
] as const;
type Metric = (typeof METRICS)[number];
type Row = { shelterId: string; metrics: Record<Metric, number | null> };

export function cohortMedian(values: Array<number | null>) {
  const sorted = values
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  if (sorted.length < MIN_SAMPLE) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

@Injectable()
export class ShelterMetricsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(shelterId: string, viewer: CurrentUserPayload) {
    const admin = viewer.role === String(Role.ADMIN);
    if (
      !admin &&
      (viewer.role !== String(Role.SHELTER) || viewer.userId !== shelterId)
    ) {
      throw new NotFoundException('Shelter not found');
    }

    const filter = admin ? Prisma.empty : Prisma.sql`AND id = ${shelterId}`;
    const rows = await this.prisma.$queryRaw<Row[]>(Prisma.sql`
      WITH shelters AS (
        SELECT id FROM users WHERE role = 'SHELTER' AND status = 'ACTIVE' ${filter}
      ), listings AS (
        SELECT current_owner_id AS shelter_id, COUNT(*) AS n
        FROM pets JOIN shelters s ON s.id = current_owner_id
        WHERE archived_at IS NULL GROUP BY 1
      ), stage_times AS (
        SELECT a.id, a.owner_id, a.created_at AS requested,
          MIN(e.created_at) FILTER (WHERE e.event_type = 'ADOPTION_APPROVED') AS approved,
          MIN(e.created_at) FILTER (WHERE e.event_type = 'ADOPTION_COMPLETED') AS completed,
          a.escrow_id
        FROM adoptions a
        JOIN shelters s ON s.id = a.owner_id
        LEFT JOIN event_logs e ON e.entity_id = a.id AND e.entity_type = 'ADOPTION'
          AND e.event_type IN ('ADOPTION_APPROVED', 'ADOPTION_COMPLETED')
        GROUP BY a.id, a.owner_id, a.created_at, a.escrow_id
      ), agreements AS (
        SELECT t.owner_id AS shelter_id,
          COUNT(*) FILTER (WHERE completed >= requested) AS completion_n,
          percentile_cont(0.5) WITHIN GROUP (
            ORDER BY EXTRACT(EPOCH FROM (completed - requested)) / 3600
          ) FILTER (WHERE completed >= requested) AS completion_hours,
          COUNT(*) FILTER (WHERE approved >= requested) AS approval_n,
          percentile_cont(0.5) WITHIN GROUP (
            ORDER BY EXTRACT(EPOCH FROM (approved - requested)) / 3600
          ) FILTER (WHERE approved >= requested) AS approval_hours,
          COUNT(t.escrow_id) AS escrow_n,
          COUNT(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM event_logs e WHERE e.entity_type = 'ESCROW'
              AND e.entity_id = t.escrow_id AND e.event_type = 'DISPUTE_OPENED'
          )) AS disputed_n
        FROM stage_times t GROUP BY 1
      ), ratings AS (
        SELECT subject_id AS shelter_id, COUNT(*) AS n, AVG(rating) AS average
        FROM reviews JOIN shelters s ON s.id = subject_id GROUP BY 1
      )
      SELECT s.id AS "shelterId", JSON_BUILD_OBJECT(
        'listings', CASE WHEN l.n >= ${MIN_SAMPLE} THEN l.n END,
        'timeToAdoptionHours', CASE WHEN a.completion_n >= ${MIN_SAMPLE} THEN a.completion_hours END,
        'approvalResponseHours', CASE WHEN a.approval_n >= ${MIN_SAMPLE} THEN a.approval_hours END,
        'disputeRate', CASE WHEN a.escrow_n >= ${MIN_SAMPLE} THEN a.disputed_n::numeric / a.escrow_n END,
        'averageRating', CASE WHEN r.n >= ${MIN_SAMPLE} THEN r.average END
      ) AS metrics
      FROM shelters s
      LEFT JOIN listings l ON l.shelter_id = s.id
      LEFT JOIN agreements a ON a.shelter_id = s.id
      LEFT JOIN ratings r ON r.shelter_id = s.id
    `);
    const target = rows.find((row) => row.shelterId === shelterId);
    if (!target) throw new NotFoundException('Shelter not found');

    return {
      ...target,
      minimumSample: MIN_SAMPLE,
      ...(admin
        ? {
            platformMedian: Object.fromEntries(
              METRICS.map((metric) => [
                metric,
                cohortMedian(rows.map((row) => row.metrics[metric])),
              ]),
            ),
          }
        : {}),
    };
  }
}
