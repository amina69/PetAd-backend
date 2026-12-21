import { Role } from '../auth/enums/role.enum';
import type { PrismaService } from '../prisma/prisma.service';
import { ShelterMetricsService, cohortMedian } from './shelter-metrics.service';

describe('shelter metrics', () => {
  const query = jest.fn();
  const service = new ShelterMetricsService({
    $queryRaw: query,
  } as unknown as PrismaService);
  const metrics = {
    listings: null,
    timeToAdoptionHours: null,
    approvalResponseHours: null,
    disputeRate: null,
    averageRating: null,
  };
  beforeEach(() => query.mockReset());

  it('conceals another shelter without touching the database', async () => {
    await expect(
      service.get('shelter-b', {
        userId: 'shelter-a',
        role: Role.SHELTER,
        email: '',
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(query).not.toHaveBeenCalled();
  });

  it('returns suppressed metrics for the owning shelter and no peer comparisons', async () => {
    query.mockResolvedValue([{ shelterId: 'shelter-a', metrics }]);
    const result = await service.get('shelter-a', {
      userId: 'shelter-a',
      role: Role.SHELTER,
      email: '',
    });
    expect(result.metrics).toEqual(metrics);
    expect(result).not.toHaveProperty('platformMedian');
  });

  it('suppresses the median for fewer than five visible peers', () => {
    expect(cohortMedian([10, 30, 40, 50, null])).toBeNull();
    expect(cohortMedian([10, 20, 30, 40, 50, null])).toBe(30);
    expect(cohortMedian([10, 20, 30, 40, 50, 60])).toBe(35);
  });
});
