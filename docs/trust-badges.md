# Trust badges
The TRUSTED_ADOPTER badge requires an active account, a projected score of at
least 80, and three distinct completed adoptions as the adopter with a
matching completion event. Rules read the existing trust projection and
are evaluated on normal projection updates and nightly recomputation.
Recomputing an unchanged score still evaluates the badge. Awards, revocations,
and their supporting event IDs are stored atomically and idempotently.
The public user profile includes the badge code and opaque IDs, not event
payloads or identity records. Deploy the database migration before the app.

ID_VERIFIED and VERIFIED_SHELTER require dedicated evidence types; verifying
an adoption document, joining as a shelter, or holding a wallet key does not
prove identity or shelter certification. CLEAN_RECORD_12M is not awarded from
missing historical records. Those rules remain pending documented evidence
and product policies.
