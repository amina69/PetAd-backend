# Explainable adoption insights groundwork

The pure estimator consumes privacy-reviewed listing read-model snapshots.
It takes the median completed time in the narrowest cohort containing at
least five observations: species/age/region, species/age, or species. It
exposes that basis and a confidence note. Listing-quality hints use only
photo count, description length, and known health information; they do
not make decisions about users. Neither estimator is wired to production.
Cohorts of completed cases are biased toward completed adoptions; the
result is not an estimate of all outcomes.

## Historical evaluation

Call `backtestAdoption(records, cutoff)` on authorized historical snapshots,
using feature values recorded at listing time. Records contain a
de-identified listing ID, listing features, listing date and confirmed
completion date; the caller must supply at most one completion per listing.
No user or adopter attributes are needed. Training ends before cutoff and
evaluation starts at cutoff. Report coverage with mean absolute error in
days; neither should be published if it exposes a sparse cohort.

No authorized historical dataset was available for this branch. Actual
historical coverage and error are unknown; the fixture verifies the
calculation, not real performance.
