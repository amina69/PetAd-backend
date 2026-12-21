import { assembleOverview, overviewRange } from './platform-overview.service';

describe('platform overview UTC buckets', () => {
  it('fills empty days, reconciles totals, and keeps separate decimal currencies', () => {
    const result = assembleOverview(overviewRange('2026-12-01', '2026-12-03'), [
      {
        day: '2026-12-01',
        kind: 'newUsers',
        n: '3',
        asset: null,
        issuer: null,
      },
      {
        day: '2026-12-03',
        kind: 'newUsers',
        n: '2',
        asset: null,
        issuer: null,
      },
      {
        day: '2026-12-01',
        kind: 'volume',
        n: '0.1',
        asset: 'XLM',
        issuer: null,
      },
      {
        day: '2026-12-03',
        kind: 'volume',
        n: '0.2',
        asset: 'XLM',
        issuer: null,
      },
      {
        day: '2026-12-03',
        kind: 'volume',
        n: '1',
        asset: 'USD',
        issuer: 'issuer',
      },
    ]);
    expect(result.series.map(({ newUsers }) => newUsers)).toEqual([3, 0, 2]);
    expect(result.totals.newUsers).toBe(5);
    expect(result.totals.escrowVolume.map(({ amount }) => amount)).toEqual([
      '1',
      '0.3',
    ]);
  });

  it('uses Monday boundaries for partial weeks', () => {
    const { series } = assembleOverview(
      overviewRange('2026-12-06', '2026-12-07', 'week'),
      [],
    );
    expect(series.map(({ period }) => period)).toEqual([
      '2026-11-30',
      '2026-12-07',
    ]);
  });

  it('rejects invalid dates, inverted or excessive ranges, and unknown grouping', () => {
    expect(() => overviewRange('2026-02-30', '2026-03-02')).toThrow();
    expect(() => overviewRange('2027-01-01', '2026-01-01')).toThrow();
    expect(() => overviewRange('2026-01-01', '2027-02-01')).toThrow();
    expect(() => overviewRange('2026-01-01', '2026-01-31', 'hour')).toThrow();
  });
});
