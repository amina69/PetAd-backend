# Blockchain Anchoring (BE-140)

## Overview

Blockchain anchoring provides a cryptographically verifiable audit trail for domain events by batching event hashes and committing them to the Stellar network.

## Threat Model: What Anchoring Proves and Doesn't

### What Anchoring Proves
- **Existence:** Proves that a specific set of events existed in the application ledger at the time the anchor batch was created and submitted.
- **Integrity:** Proves that the event data has not been tampered with or modified since the anchor batch was computed, as any change to an event payload or sequence alters its hash and invalidates the Merkle root.

### What Anchoring Does NOT Prove
- **Truthfulness / Real-World Validity:** Anchoring does not verify that the business facts recorded in the events are truthful or correct in the real world (e.g., if an event records that a pet was adopted, anchoring proves that the event was recorded and unchanged, but does not guarantee the adopter actually took physical custody of the animal).
- **Source Integrity before anchoring:** Events inserted into the database prior to batching rely on database security and immutability triggers (`EventLedger` trigger).

## Proof Format

A verification proof bundle contains:
- `batchId`: Identifier of the anchoring batch on-chain.
- `txHash`: Stellar transaction hash where the batch root was anchored.
- `eventHash`: The hash of the target event.
- `merkleProof`: Array of sibling hashes forming the path from the event hash to the batch Merkle root.
- `algorithmVersion`: Version of the hashing / anchoring algorithm used.

## Standalone Verification Script

Below is a standalone TypeScript/JavaScript script that a third party can use to verify an event using only public chain data and the proof bundle:

```typescript
import * as crypto from 'crypto';

interface ProofBundle {
  eventHash: string;
  merkleProof: Array<{ position: 'left' | 'right'; hash: string }>;
  expectedRoot: string;
}

function verifyProof(proof: ProofBundle): boolean {
  let currentHash = proof.eventHash;

  for (const sibling of proof.merkleProof) {
    const combined = sibling.position === 'left'
      ? sibling.hash + currentHash
      : currentHash + sibling.hash;
    currentHash = crypto.createHash('sha256').update(combined).digest('hex');
  }

  return currentHash === proof.expectedRoot;
}
```
