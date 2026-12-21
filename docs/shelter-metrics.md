# Shelter performance metrics
`GET /api/v1/analytics/shelters/:id` returns a shelter's listing count,
request-to-completion and request-to-approval medians in hours, disputed
adoption escrow fraction, and average received rating. Timings use recorded
first lifecycle events, not mutable record timestamps. Listings reflect
currently owned, non-archived pets; adoption metrics use the historical
owner on the adoption. Ratings use the currently persisted review model.

A shelter may only query itself; any other ID returns 404 before data lookup.
Administrators may query any active shelter and receive platform medians.
Each metric needs five qualifying records; platform medians independently
need five visible shelter values. Suppressed values are null, not zero.
