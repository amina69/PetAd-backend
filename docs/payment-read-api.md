# Payment lists and details

`GET /api/v1/payments` lists only the caller's payments unless the caller has
the administrator role. Optional `status`, `from` and `to` filter the
results. Dates use inclusive UTC calendar days (`YYYY-MM-DD`). Keep the
same filters and use the returned opaque `nextCursor` for subsequent pages.

`GET /api/v1/payments/:id` returns ledger lines and refunds for the owner or
an administrator; other callers get 404. List and detail items expose
`relatedEntity`, the server-calculated `refundable` flag, and a `money`
object with `amountMinor` and `currency`. Amounts are exact decimal strings
representing integer minor units, including values above JavaScript's safe
integer range. Existing amount fields remain unchanged for consumers.
The flag is informational; refund execution must separately recheck the
current policy, status and remaining balance.
