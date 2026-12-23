# Verifying an anchored event (BE-136)

`POST /api/v1/verify/proof` lets anyone check that an event is part of a batch
that the platform anchored on Stellar. It needs no account, is rate limited
(20 requests per minute per client), and only ever sees hashes: a request that
carries an event payload, or any field not listed below, is rejected with
`400`.

Anchoring proves that an event with this hash existed, unchanged, when the
batch was anchored. It does not prove that what the event says is true.

## Proof format

Each event's hash is a leaf of a Merkle tree built over the events of one
batch, in global position order.

| Rule          | Definition                                                                    |
| ------------- | ----------------------------------------------------------------------------- |
| Leaf          | `SHA-256(0x00 ‖ eventHash)`                                                   |
| Inner node    | `SHA-256(0x01 ‖ left ‖ right)`                                                |
| Odd node      | The last node of a level with no partner moves up unchanged (no duplication). |
| Path          | From the leaf up: each sibling `hash` and its `position` (`left` or `right`). |
| Hash encoding | 32 bytes, lower- or upper-case hex.                                           |

The `0x00` / `0x01` prefixes keep a leaf from ever being passed off as an
inner node (second-preimage protection). A promoted node adds no step to the
path, so paths in an unbalanced tree can be shorter than `log2(n)`.

## On-chain encoding

The platform account (`STELLAR_PUBLIC_KEY`) writes the batch root in the
anchoring transaction, either as the transaction's hash memo or as a
`manage_data` entry named `petad:v1:<batchId>` whose value is the 32-byte root
(raw bytes or 64 hex characters). A transaction from any other account, or a
failed one, never verifies.

## Request

```json
{
  "eventHash": "9f2c…64 hex…",
  "path": [
    { "hash": "c1d4…", "position": "left" },
    { "hash": "77ab…", "position": "right" }
  ],
  "txHash": "3e5a…64 hex…",
  "merkleRoot": "optional: the root the proof claims",
  "batchId": "optional: only match the petad:v1:<batchId> entry"
}
```

The same route still accepts trust proof bundles from `GET /users/:id/trust`
(see [trust-scoring.md](trust-scoring.md)); a body with `eventHash` is an
inclusion proof, and it may not also carry bundle fields.

## Response

```json
{
  "valid": true,
  "anchoredAt": "2026-12-20T08:30:00.000Z",
  "txHash": "3e5a…",
  "explorerUrl": "https://stellar.expert/explorer/testnet/tx/3e5a…"
}
```

`anchoredAt`, `txHash` and `explorerUrl` are only set when `valid` is `true`
(`explorerUrl` is `null` on networks without a public explorer). When `valid`
is `false`, `reason` says why:

| Reason                     | Meaning                                                           |
| -------------------------- | ----------------------------------------------------------------- |
| `ROOT_MISMATCH`            | The path does not lead to the `merkleRoot` the proof claims.      |
| `TX_NOT_FOUND`             | Horizon has no transaction with this hash.                        |
| `TX_FAILED`                | The transaction exists but failed.                                |
| `UNTRUSTED_ANCHOR_ACCOUNT` | The transaction was not submitted by the platform account.        |
| `ROOT_NOT_ANCHORED`        | The recomputed root is not in the transaction (a tampered proof). |

`503` means Horizon could not be reached (or anchoring is not configured on
the server); retry later. Answers are cached for 30 seconds and transaction
reads for 60 seconds; outages are never cached.

## Verifying without the API

Anyone can repeat the check with only the proof and public chain data:

```js
// node verify.mjs <proof.json>
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const proof = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const sha = (...parts) =>
  parts.reduce((h, p) => h.update(p), createHash('sha256')).digest('hex');
const hex = (h) => Buffer.from(h, 'hex');

let node = sha(Buffer.from([0x00]), hex(proof.eventHash));
for (const step of proof.path) {
  node =
    step.position === 'left'
      ? sha(Buffer.from([0x01]), hex(step.hash), hex(node))
      : sha(Buffer.from([0x01]), hex(node), hex(step.hash));
}

const horizon = 'https://horizon-testnet.stellar.org';
const tx = await (
  await fetch(`${horizon}/transactions/${proof.txHash}`)
).json();
const ops = await (
  await fetch(`${horizon}/transactions/${proof.txHash}/operations?limit=200`)
).json();
const roots = [
  tx.memo_type === 'hash'
    ? Buffer.from(tx.memo, 'base64').toString('hex')
    : null,
  ...ops._embedded.records
    .filter(
      (op) => op.type === 'manage_data' && op.name.startsWith('petad:v1:'),
    )
    .map((op) => Buffer.from(op.value, 'base64'))
    .map((v) =>
      v.length === 32 ? v.toString('hex') : v.toString('ascii').toLowerCase(),
    ),
];

console.log({
  root: node,
  submittedBy: tx.source_account, // compare with the platform's public key
  successful: tx.successful,
  anchored: roots.includes(node),
});
```
