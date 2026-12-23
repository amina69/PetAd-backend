import { createHash } from 'node:crypto';

/**
 * Merkle inclusion proofs for anchored event batches (BE-136).
 *
 * The hashing rules are the contract between the batch builder, the
 * inclusion-proof API and anyone verifying a proof independently:
 *
 * - Leaves are event hashes (32-byte SHA-256, hex) in global position order.
 * - Domain separation stops a leaf from being passed off as an inner node:
 *     leaf = SHA-256(0x00 || eventHash)
 *     node = SHA-256(0x01 || left || right)
 * - An odd node at the end of a level is promoted to the next level
 *   unchanged (never duplicated), so that level contributes no path step.
 * - A proof path lists, from the leaf upwards, each sibling hash and the side
 *   the sibling sits on (`left` or `right`).
 */

export const MERKLE_LEAF_PREFIX = 0x00;
export const MERKLE_NODE_PREFIX = 0x01;

export type SiblingPosition = 'left' | 'right';

export interface MerklePathStep {
  /** Sibling node hash, 32-byte hex. */
  hash: string;
  /** Side of the sibling relative to the node being proven. */
  position: SiblingPosition;
}

export const HEX_32_BYTES = /^[0-9a-f]{64}$/i;

function toBytes(hex: string): Buffer {
  if (!HEX_32_BYTES.test(hex)) {
    throw new Error('Merkle hashes must be 32-byte hex strings');
  }
  return Buffer.from(hex, 'hex');
}

function sha256(...parts: Buffer[]): string {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
}

export function merkleLeafHash(eventHash: string): string {
  return sha256(Buffer.from([MERKLE_LEAF_PREFIX]), toBytes(eventHash));
}

export function merkleNodeHash(left: string, right: string): string {
  return sha256(
    Buffer.from([MERKLE_NODE_PREFIX]),
    toBytes(left),
    toBytes(right),
  );
}

/** Recompute the batch root implied by an event hash and its proof path. */
export function merkleRootFromPath(
  eventHash: string,
  path: readonly MerklePathStep[],
): string {
  let current = merkleLeafHash(eventHash);
  for (const step of path) {
    current =
      step.position === 'left'
        ? merkleNodeHash(step.hash, current)
        : merkleNodeHash(current, step.hash);
  }
  return current;
}
