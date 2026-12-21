import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const DAY = 86_400_000;
type Metric =
  | 'newUsers'
  | 'listings'
  | 'requests'
  | 'completions'
  | 'activeCustody'
  | 'escrows'
  | 'disputedEscrows';
type Granularity = 'day' | 'week' | 'month';
type Counts = Record<Metric, number>;
type Row = {
  day: string;
  kind: Metric | 'volume';
  n: string;
  asset: string | null;
  issuer: string | null;
};

function isoDay(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

function strictDay(input: string | undefined) {
  if (typeof input !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(input)) {
    throw new BadRequestException('Use UTC dates in YYYY-MM-DD format');
  }
  const value = Date.parse(input + 'T00:00:00Z');
  if (!Number.isFinite(value) || isoDay(value) !== input) {
    throw new BadRequestException('Use valid UTC calendar dates');
  }
  return value;
}

export function overviewRange(
  from?: string,
  to?: string,
  granularity?: string,
) {
  const end = strictDay(to) + DAY;
  const start = strictDay(from);
  const group = granularity ?? 'day';
  if (group !== 'day' && group !== 'week' && group !== 'month') {
    throw new BadRequestException('granularity must be day, week or month');
  }
  if (start >= end || end - start > 366 * DAY) {
    throw new BadRequestException('Select a range of 1–366 days');
  }
  return { start, end, group: group as Granularity };
}

function bucket(ms: number, group: Granularity) {
  const date = new Date(ms);
  if (group === 'month') date.setUTCDate(1);
  if (group === 'week')
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return isoDay(date.getTime());
}

function accumulator() {
  const counts: Counts = {
    newUsers: 0,
    listings: 0,
    requests: 0,
    completions: 0,
    activeCustody: 0,
    escrows: 0,
    disputedEscrows: 0,
  };
  const volume = new Map<
    string,
    { assetCode: string; assetIssuer: string | null; amount: Prisma.Decimal }
  >();
  return { counts, volume };
}

function add(target: ReturnType<typeof accumulator>, row: Row) {
  if (row.kind !== 'volume') {
    target.counts[row.kind] += Number(row.n);
    return;
  }
  if (!row.asset) return;
  const key = JSON.stringify([row.asset, row.issuer]);
  const prior = target.volume.get(key);
  target.volume.set(key, {
    assetCode: row.asset,
    assetIssuer: row.issuer,
    amount: (prior?.amount ?? new Prisma.Decimal(0)).plus(row.n),
  });
}

function response(target: ReturnType<typeof accumulator>) {
  const { counts, volume } = target;
  return {
    ...counts,
    disputeRate: counts.escrows ? counts.disputedEscrows / counts.escrows : 0,
    escrowVolume: [...volume.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, item]) => ({ ...item, amount: item.amount.toFixed() })),
  };
}

export function assembleOverview(
  range: ReturnType<typeof overviewRange>,
  rows: Row[],
) {
  const points = new Map<string, ReturnType<typeof accumulator>>();
  for (let day = range.start; day < range.end; day += DAY) {
    const key = bucket(day, range.group);
    if (!points.has(key)) points.set(key, accumulator());
  }
  const total = accumulator();
  for (const row of rows) {
    const day = Date.parse(row.day + 'T00:00:00Z');
    if (day < range.start || day >= range.end) continue;
    const point = points.get(bucket(day, range.group));
    if (point) {
      add(point, row);
      add(total, row);
    }
  }
  return {
    timezone: 'UTC',
    granularity: range.group,
    totals: response(total),
    series: [...points].map(([period, point]) => ({
      period,
      ...response(point),
    })),
  };
}

@Injectable()
export class PlatformOverviewService {
  private readonly cache = new Map<
    string,
    { until: number; result: ReturnType<typeof assembleOverview> }
  >();

  constructor(private readonly prisma: PrismaService) {}

  async overview(from?: string, to?: string, granularity?: string) {
    const range = overviewRange(from, to, granularity);
    const key = JSON.stringify(range);
    const cached = this.cache.get(key);
    if (cached && cached.until > Date.now()) return cached.result;

    const begin = new Date(range.start);
    const end = new Date(range.end);
    const rows = await this.prisma.$queryRaw<Row[]>`
      WITH activity AS (
        SELECT created_at, 'newUsers' AS kind FROM users
          WHERE created_at >= ${begin} AND created_at < ${end}
        UNION ALL
        SELECT created_at, 'requests' FROM adoptions
          WHERE created_at >= ${begin} AND created_at < ${end}
        UNION ALL
        SELECT e.created_at, 'listings' FROM event_logs e
          WHERE e.event_type = 'PET_LISTED'
            AND e.created_at >= ${begin} AND e.created_at < ${end}
        UNION ALL
        SELECT MIN(e.created_at), 'completions' FROM event_logs e
          WHERE e.event_type = 'ADOPTION_COMPLETED' AND e.entity_type = 'ADOPTION'
            AND e.created_at < ${end}
          GROUP BY e.entity_id HAVING MIN(e.created_at) >= ${begin}
        UNION ALL
        SELECT start_date, 'activeCustody' FROM custodies
          WHERE start_date >= ${begin} AND start_date < ${end}
            AND status <> 'CANCELLED'
        UNION ALL
        SELECT created_at, 'escrows' FROM escrows
          WHERE created_at >= ${begin} AND created_at < ${end}
        UNION ALL
        SELECT sc.created_at, 'disputedEscrows'
          FROM escrows sc
          WHERE sc.created_at >= ${begin} AND sc.created_at < ${end}
            AND EXISTS (
              SELECT 1 FROM event_logs e WHERE e.entity_type = 'ESCROW'
                AND e.entity_id = sc.id AND e.event_type = 'DISPUTE_OPENED'
                AND e.created_at < ${end}
            )
      )
      SELECT TO_CHAR(created_at, 'YYYY-MM-DD') AS day, kind,
        COUNT(*)::text AS n, NULL::text AS asset, NULL::text AS issuer
      FROM activity GROUP BY 1, 2
      UNION ALL
      SELECT TO_CHAR(sc.created_at, 'YYYY-MM-DD'), 'volume',
        SUM(sc.amount)::text, sc.asset_code, sc.asset_issuer
      FROM escrows sc
      WHERE sc.created_at >= ${begin} AND sc.created_at < ${end}
      GROUP BY 1, 4, 5
    `;
    const result = assembleOverview(range, rows);
    if (this.cache.size >= 128) {
      for (const oldest of this.cache.keys()) {
        this.cache.delete(oldest);
        break;
      }
    }
    this.cache.set(key, { until: Date.now() + 30_000, result });
    return result;
  }
}
