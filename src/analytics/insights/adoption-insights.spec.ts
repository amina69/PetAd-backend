import {
  type CompletedListing,
  estimateAdoption,
  backtestAdoption,
} from './adoption-insights';

const signal = {
  species: 'DOG',
  ageYears: 3,
  region: 'Lagos',
  photoCount: 0,
  descriptionLength: 100,
  hasHealthInfo: false,
};
const records: CompletedListing[] = [1, 2, 3, 4, 5].map((amount) => ({
  listingId: String(amount),
  features: signal,
  listedAt: '2025-01-01T00:00:00Z',
  completedAt: `2025-01-0${amount + 1}T00:00:00Z`,
}));

it('uses a median, exposes its basis and suggests only listing improvements', () => {
  const result = estimateAdoption(signal, records, '2025-02-01T00:00:00Z');
  expect(result).toMatchObject({
    estimatedDays: 3,
    basis: 'species-age-region',
    confidence: 'low',
    features: { species: 'dog', ageBand: 'adult', region: 'lagos' },
    quality: {
      score: 35,
      recommendations: [
        'Add clear photos.',
        'Add known health and vaccination information.',
      ],
    },
  });
});

it('does not use future completions or tiny cohorts', () => {
  expect(
    estimateAdoption(signal, records, '2025-01-04T00:00:00Z').estimatedDays,
  ).toBeNull();
});

it('measures error on a forward holdout without training on its outcomes', () => {
  const later = {
    listingId: 'later',
    features: signal,
    listedAt: '2025-02-02T00:00:00Z',
    completedAt: '2025-02-10T00:00:00Z',
  };
  expect(
    backtestAdoption([...records, later], '2025-02-01T00:00:00Z'),
  ).toMatchObject({
    coverage: 1,
    trainingCount: 5,
    holdoutCount: 1,
    meanAbsoluteErrorDays: 5,
  });
});
