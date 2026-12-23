# Refund requests (review branch)
Owners can submit a request for an eligible payment and view their latest 50
requests including denial reasons. An administrator can approve all/part or deny.
A decision records its actor, timestamp and reason once. The payment row lock
serializes request and decision operations; a partial unique index enforces at
most one pending or approved-unsettled request per payment.

Approvals are **pending settlement**, not refunds. No external transaction or
notification is triggered by this branch. The existing direct refund path calls
its provider before its final SQL cap check, so connecting it to this endpoint
would not safely reserve funds. Before enabling automated payout, use one
atomic balance reservation across every payout path, a durable refund outbox,
provider idempotency keys, reconciliation, and a notification emitted only
after the relevant durable state change. This branch must not be advertised as
fully satisfying issue #352.
