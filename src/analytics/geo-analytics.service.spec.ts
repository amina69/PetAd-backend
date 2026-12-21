import type { PrismaService } from '../prisma/prisma.service';
import { GeoAnalyticsService } from './geo-analytics.service';

describe('GeoAnalyticsService', () => {
  it('omits sparse cells, never returns coordinates and counts distinct demand', async () => {
    const region = { country: 'ng', state: 'lagos', city: 'ikeja' };
    const query = jest.fn().mockResolvedValue([
      { ...region, listings: 4, interestedAdopters: 6 },
      { ...region, listings: 5, interestedAdopters: 4 },
      { ...region, listings: 5, interestedAdopters: 6, latitude: 6.123 },
    ]);
    const service = new GeoAnalyticsService({
      $queryRaw: query,
    } as unknown as PrismaService);
    expect(await service.patterns()).toEqual({
      distanceDistribution: null,
      regions: [
        { ...region, listings: 5, interestedAdopters: 6, underServed: true },
      ],
    });
    expect(query).toHaveBeenCalledTimes(1);
  });
});
