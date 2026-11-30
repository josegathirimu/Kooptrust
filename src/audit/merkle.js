// Merkle batching so many ledger events can be committed with one 32-byte root on Stellar.
// Domain-separated (RFC 6962 style): leaf = SHA256(0x00 || eventHash), node = SHA256(0x01 || left || right).
// An unpaired node at the end of a level is promoted unchanged.
import { createHash } from 'node:crypto';

const h = (prefix, ...bufs) => createHash('sha256').update(Buffer.from([prefix])).update(Buffer.concat(bufs)).digest();

export const leafHash = (eventHashHex) => h(0x00, Buffer.from(eventHashHex, 'hex'));

/** @returns {{ root: string, proofs: Array<Array<{side:'L'|'R', hash:string}>> }} */
export function buildMerkleTree(eventHashes) {
  if (!eventHashes.length) throw new Error('Cannot build a Merkle tree with no leaves.');
  let level = eventHashes.map(leafHash);
  let index = eventHashes.map((_, i) => i);          // position of each original leaf in the current level
  const proofs = eventHashes.map(() => []);

  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(i + 1 < level.length ? h(0x01, level[i], level[i + 1]) : level[i]);
    }
    index = index.map((pos, leaf) => {
      const sib = pos % 2 === 0 ? pos + 1 : pos - 1;
      if (sib < level.length) proofs[leaf].push({ side: pos % 2 === 0 ? 'R' : 'L', hash: level[sib].toString('hex') });
      return Math.floor(pos / 2);
    });
    level = next;
  }
  return { root: level[0].toString('hex'), proofs };
}

/** Recompute the root from an event hash and its inclusion proof. */
export function rootFromProof(eventHashHex, proof) {
  let acc = leafHash(eventHashHex);
  for (const step of proof) {
    const sib = Buffer.from(step.hash, 'hex');
    acc = step.side === 'L' ? h(0x01, sib, acc) : h(0x01, acc, sib);
  }
  return acc.toString('hex');
}

export const verifyProof = (eventHashHex, proof, rootHex) => rootFromProof(eventHashHex, proof) === rootHex;
