import { createHash } from 'node:crypto';
import {
  MerklePathStep,
  merkleLeafHash,
  merkleNodeHash,
  merkleRootFromPath,
} from './merkle-proof';

const sha = (...parts: Buffer[]) => {
  const hash = createHash('sha256');
  parts.forEach((part) => hash.update(part));
  return hash.digest('hex');
};
const hex = (value: string) => Buffer.from(value, 'hex');
const eventHash = (i: number) => sha(Buffer.from(`event-${i}`));

/**
 * Reference tree builder written independently of the module under test:
 * promote (never duplicate) the odd node at the end of a level.
 */
function buildTree(eventHashes: string[]) {
  let level = eventHashes.map((h) => sha(Buffer.from([0x00]), hex(h)));
  const paths: MerklePathStep[][] = eventHashes.map(() => []);
  let positions = eventHashes.map((_, i) => i);

  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(
        i + 1 < level.length
          ? sha(Buffer.from([0x01]), hex(level[i]), hex(level[i + 1]))
          : level[i],
      );
    }
    positions = positions.map((pos, leaf) => {
      const sibling = pos % 2 === 0 ? pos + 1 : pos - 1;
      if (sibling < level.length) {
        paths[leaf].push({
          hash: level[sibling],
          position: sibling < pos ? 'left' : 'right',
        });
      }
      return Math.floor(pos / 2);
    });
    level = next;
  }
  return { root: level[0], paths };
}

describe('merkle proofs', () => {
  it('separates leaf and node hashing domains', () => {
    const a = eventHash(1);
    const b = eventHash(2);
    expect(merkleLeafHash(a)).toBe(sha(Buffer.from([0x00]), hex(a)));
    expect(merkleNodeHash(a, b)).toBe(sha(Buffer.from([0x01]), hex(a), hex(b)));
    // An inner node can never be replayed as a leaf.
    expect(merkleLeafHash(a)).not.toBe(sha(hex(a)));
  });

  it('matches hand-computed roots for 1, 2 and 3 leaves', () => {
    const [h1, h2, h3] = [1, 2, 3].map(eventHash);
    const l = (h: string) => sha(Buffer.from([0x00]), hex(h));
    const n = (x: string, y: string) =>
      sha(Buffer.from([0x01]), hex(x), hex(y));

    expect(buildTree([h1]).root).toBe(l(h1));
    expect(buildTree([h1, h2]).root).toBe(n(l(h1), l(h2)));
    // Third leaf is promoted, not paired with itself.
    expect(buildTree([h1, h2, h3]).root).toBe(n(n(l(h1), l(h2)), l(h3)));
    expect(merkleRootFromPath(h3, buildTree([h1, h2, h3]).paths[2])).toBe(
      n(n(l(h1), l(h2)), l(h3)),
    );
  });

  it('proves every leaf of batches of 1-64 events', () => {
    for (let size = 1; size <= 64; size += 1) {
      const leaves = Array.from({ length: size }, (_, i) => eventHash(i));
      const { root, paths } = buildTree(leaves);
      leaves.forEach((leaf, i) => {
        expect(merkleRootFromPath(leaf, paths[i])).toBe(root);
      });
    }
  });

  it('gives a different root for any tampering', () => {
    const leaves = Array.from({ length: 7 }, (_, i) => eventHash(i));
    const { root, paths } = buildTree(leaves);
    const path = paths[4];

    expect(merkleRootFromPath(eventHash(99), path)).not.toBe(root);
    const flipped = path.map((step, i) =>
      i === 0
        ? {
            ...step,
            position: step.position === 'left' ? 'right' : 'left',
          }
        : step,
    ) as MerklePathStep[];
    expect(merkleRootFromPath(leaves[4], flipped)).not.toBe(root);
    const swapped = path.map((step, i) =>
      i === 1 ? { ...step, hash: eventHash(42) } : step,
    );
    expect(merkleRootFromPath(leaves[4], swapped)).not.toBe(root);
    expect(merkleRootFromPath(leaves[4], path.slice(0, -1))).not.toBe(root);
  });

  it('rejects hashes that are not 32-byte hex', () => {
    expect(() => merkleLeafHash('abc')).toThrow(/32-byte hex/);
  });
});
