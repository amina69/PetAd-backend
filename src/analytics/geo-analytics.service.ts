import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

type RegionCounts = {
  country: string;
  state: string;
  city: string;
  listings: number;
  interestedAdopters: number;
};

@Injectable()
export class GeoAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async patterns() {
    const rows = await this.prisma.$queryRaw<RegionCounts[]>`
      SELECT LOWER(TRIM(p.country)) AS country,
             LOWER(TRIM(p.state)) AS state,
             LOWER(TRIM(p.city)) AS city,
             COUNT(DISTINCT p.id)::int AS listings,
             COUNT(DISTINCT a.adopter_id)::int AS "interestedAdopters"
      FROM pets p
      LEFT JOIN adoptions a ON a.pet_id = p.id
      WHERE p.archived_at IS NULL
        AND NULLIF(TRIM(p.country), '') IS NOT NULL
        AND NULLIF(TRIM(p.state), '') IS NOT NULL
        AND NULLIF(TRIM(p.city), '') IS NOT NULL
      GROUP BY 1, 2, 3
      HAVING COUNT(DISTINCT p.id) >= 5
        AND (COUNT(DISTINCT a.adopter_id) = 0 OR COUNT(DISTINCT a.adopter_id) >= 5)
      ORDER BY 1, 2, 3
    `;
    return {
      // No adopter coordinates are stored. Do not infer them from profile text.
      distanceDistribution: null,
      regions: rows
        .filter(
          (row) =>
            row.listings >= 5 &&
            (row.interestedAdopters === 0 || row.interestedAdopters >= 5),
        )
        .map(({ country, state, city, listings, interestedAdopters }) => ({
          country,
          state,
          city,
          listings,
          interestedAdopters,
          underServed: interestedAdopters > listings,
        })),
    };
  }
}
