# Stellar integration layer

| File | What it is |
|---|---|
| `stellar.gateway.ts` | `StellarGateway`, the seam every Stellar call goes through (create account, pay, read account, read transaction). |
| `horizon-stellar.gateway.ts` | The real gateway, on Horizon via `@stellar/stellar-sdk`. Used when `STELLAR_ENABLED=true`. |
| `testing/fake-stellar.gateway.ts` | `FakeStellarGateway`, an in-memory ledger: deterministic keys and hashes, real balance, reserve, fee and trustline rules, and `failNext()` for scripted failures. The default when Stellar is disabled, and what unit and e2e tests use. |
| `testing/stellar-gateway.contract.ts` | The behaviour every gateway must have. It runs against the fake in `npm test` and against testnet in `npm run test:stellar`. |
| `stellar-error.mapper.ts` | Maps Horizon failures to stable `STELLAR_*` codes, user-safe messages and a retry policy. |

## Errors and retries

Every gateway method fails with a `StellarException`: `code` (stable, see
`src/common/exceptions/error-codes.ts`), a message safe to show a user,
`resultCode` (the Horizon code, e.g. `op_underfunded`) and `retryable`.

- Retryable: `tx_bad_seq`, `tx_insufficient_fee`, `tx_too_late`, timeouts,
  429, 5xx and connection errors.
- Terminal: insufficient balance, `op_underfunded`, missing trustlines,
  missing accounts, bad auth, other `tx_failed`, and anything unknown.

In a BullMQ processor, run Stellar steps through `runStellarJobStep` (or
throw `stellarJobError(error)`): a terminal failure becomes an
`UnrecoverableError`, which BullMQ never retries, and a retryable one is
retried with the job's backoff.

The raw Horizon response is logged at debug level only, through
`scrubStellarSecrets`: secret seeds and credential fields are blanked, and
the HTTP client's config is never logged.

## Tests

- `npm test` runs the contract against `FakeStellarGateway`; it needs no
  network.
- `npm run test:stellar` runs it against Horizon on testnet, with accounts
  funded by friendbot. CI runs it nightly
  (`.github/workflows/stellar-testnet.yml`) and opens an issue when it fails.
  `STELLAR_TESTNET_HORIZON_URL` and `STELLAR_FRIENDBOT_URL` point it at
  another testnet, such as a local quickstart container.
