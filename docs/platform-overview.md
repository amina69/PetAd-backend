# Platform overview
`GET /api/v1/admin/analytics/overview?from=2026-12-01&to=2026-12-31&granularity=day`
takes inclusive UTC calendar dates (up to 366 days). Only admins can query
the platform view; there is no analyst role in the current authorization
model. Days, ISO weeks starting Monday, and calendar months are supported.
Partial boundary buckets contain only the selected dates.
Counts and per-asset amounts reconcile across the series and totals.
Dispute rates are ratios, not additive values.

- New users and requests use creation timestamps.
- Listings count listing events. Completions count each adoption's first
  completion event. Active custody counts starts excluding cancelled records,
  not the number of simultaneous open cases.
- Escrow volume is the requested principal of newly created escrows,
  separated by asset and issuer, not settled revenue. Dispute rate is the
  fraction of that creation cohort with a dispute opened by the range end.
- Results are cached for 30 seconds per bounded date/granularity key.
