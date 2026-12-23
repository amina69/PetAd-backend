# Review moderation

Authenticated users can report a visible review at
`POST /api/v1/reviews/:id/report`. Repeated reports by the same user leave
the original report unchanged. Review authors cannot report themselves.

Admins can list unresolved reports at
`GET /api/v1/admin/reviews/reports?page=1&limit=20`. To resolve reports use
`PATCH /api/v1/admin/reviews/:id/moderation` with
`{"action":"hide","reason":"Violated the review guidelines"}`.
Actions are hide, restore, and delete. Delete is terminal, but retains review,
response and report records for auditing. A decision records the action,
actor, prior visibility, and reason in the event ledger in the same
transaction as the visibility change and report resolution.

Visibility is applied to review listings, summary ratings and agreement
review-derived trust inputs. Trust is recomputed after a decision. The
reviewer receives a best-effort email when SMTP is configured; this change
does not introduce a retryable notification outbox.
