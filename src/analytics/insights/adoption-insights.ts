// Only listing-level data and completed adoption observations belong here.
// Callers must populate both objects from a snapshot as of the listing date.
export type ListingFeatures = {
  species: string;
  ageYears: number | null;
  region: string | null;
  photoCount: number;
  descriptionLength: number;
  hasHealthInfo: boolean;
};

export type CompletedListing = {
  listingId: string;
  features: ListingFeatures;
  listedAt: string;
  completedAt: string;
};

const interval = 86_400_000;
const minSamples = 5;
const ageBand = (age: number | null) =>
  age === null || age < 0
    ? 'unknown'
    : age < 2
      ? 'young'
      : age < 8
        ? 'adult'
        : 'senior';
const normal = (value: string | null) => value?.trim().toLowerCase() || null;

function elapsed(record: CompletedListing): number {
  return (
    (Date.parse(record.completedAt) - Date.parse(record.listedAt)) / interval
  );
}

export function estimateAdoption(
  input: ListingFeatures,
  records: readonly CompletedListing[],
  asOf: string,
  excludeListingId?: string,
) {
  const time = Date.parse(asOf);
  const features = {
    species: normal(input.species),
    ageBand: ageBand(input.ageYears),
    region: normal(input.region),
  };
  const eligible = records.filter((record) => {
    const days = elapsed(record);
    return (
      Number.isFinite(days) &&
      days >= 0 &&
      record.listingId !== excludeListingId &&
      Date.parse(record.completedAt) < time &&
      normal(record.features.species) === features.species
    );
  });
  const byAge = eligible.filter(
    (record) => ageBand(record.features.ageYears) === features.ageBand,
  );
  const regional = features.region
    ? byAge.filter(
        (record) => normal(record.features.region) === features.region,
      )
    : [];
  const [basis, sample] =
    regional.length >= minSamples
      ? (['species-age-region', regional] as const)
      : byAge.length >= minSamples
        ? (['species-age', byAge] as const)
        : eligible.length >= minSamples
          ? (['species', eligible] as const)
          : (['unavailable', []] as const);
  const days = sample.map(elapsed).sort((a, b) => a - b);
  const middle = Math.floor(days.length / 2);
  const median =
    days.length === 0
      ? null
      : days.length % 2
        ? days[middle]
        : (days[middle - 1] + days[middle]) / 2;

  const signals = [
    {
      met: input.photoCount > 0,
      points: 35,
      recommendation: 'Add clear photos.',
    },
    {
      met: input.descriptionLength >= 100,
      points: 35,
      recommendation: 'Add a more detailed description.',
    },
    {
      met: input.hasHealthInfo,
      points: 30,
      recommendation: 'Add known health and vaccination information.',
    },
  ];
  return {
    features,
    estimatedDays: median === null ? null : Math.round(median * 10) / 10,
    basis,
    sampleSize: days.length,
    confidence:
      basis === 'unavailable'
        ? 'insufficient-history'
        : days.length >= 30 && basis === 'species-age-region'
          ? 'moderate'
          : 'low',
    note: 'Historical completions only; this is not an individual guarantee or an eligibility decision.',
    quality: {
      inputs: {
        photoCount: input.photoCount,
        descriptionLength: input.descriptionLength,
        hasHealthInfo: input.hasHealthInfo,
      },
      score: signals
        .filter((signal) => signal.met)
        .reduce((total, signal) => total + signal.points, 0),
      recommendations: signals
        .filter((signal) => !signal.met)
        .map((signal) => signal.recommendation),
    },
  };
}

export function backtestAdoption(
  records: readonly CompletedListing[],
  cutoff: string,
) {
  const split = Date.parse(cutoff);
  if (!Number.isFinite(split)) throw new Error('Invalid backtest cutoff');
  const training = records.filter(
    (record) => Date.parse(record.completedAt) < split,
  );
  const holdout = records.filter(
    (record) => Date.parse(record.listedAt) >= split && elapsed(record) >= 0,
  );
  const errors = holdout.flatMap((record) => {
    const prediction = estimateAdoption(
      record.features,
      training,
      cutoff,
      record.listingId,
    );
    return prediction.estimatedDays === null
      ? []
      : [Math.abs(prediction.estimatedDays - elapsed(record))];
  });
  return {
    cutoff,
    trainingCount: training.length,
    holdoutCount: holdout.length,
    predictedCount: errors.length,
    coverage: holdout.length ? errors.length / holdout.length : null,
    meanAbsoluteErrorDays: errors.length
      ? errors.reduce((sum, value) => sum + value, 0) / errors.length
      : null,
  };
}
