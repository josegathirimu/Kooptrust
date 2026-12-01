// npm run evidence:verify
// Offline check of docs/evidence/testnet-snapshot.json. Works after a testnet reset; needs no network.
// For every saved transaction it:
//   1. rebuilds the transaction from its signed envelope and recomputes its hash (must equal the saved hash);
//   2. checks the source account's signature over that hash;
//   3. checks the memo inside the envelope equals the memo shown in the evidence;
//   4. for anchoring transactions, checks the memo hash equals the Merkle root quoted in the evidence pages.
// A hand-edited snapshot fails step 1 or 2, because nobody but the account holder can produce the signature.
import fs from 'node:fs';
import path from 'node:path';
import { TransactionBuilder, Keypair, FeeBumpTransaction } from '@stellar/stellar-sdk';
import { config } from '../src/config.js';

const file = process.argv[2] || path.join(config.root, 'docs', 'evidence', 'testnet-snapshot.json');
const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
const evidence = ['EVIDENCE.md', 'EVIDENCE-APP-RUN.md'].map((f) => path.join(config.root, 'docs', f)).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
let bad = 0;
// Signature bytes, across SDK versions (method, plain field, or a wrapper object with .value).
const raw = (v) => (typeof v === 'function' ? raw(v()) : v && !(v instanceof Uint8Array) && v.value !== undefined ? raw(v.value) : v);
const sigBytes = (s) => Buffer.from(raw(s.signature));

for (const t of snap.transactions) {
  const problems = [];
  let tx;
  try { tx = TransactionBuilder.fromXDR(t.envelope_xdr, snap.networkPassphrase); } catch (e) { problems.push(`envelope does not decode: ${e.message}`); }
  if (tx) {
    const inner = tx instanceof FeeBumpTransaction ? tx.innerTransaction : tx;
    const hash = Buffer.from(tx.hash()).toString('hex');
    if (hash !== t.hash) problems.push(`hash recomputed from envelope is ${hash}`);
    const signer = Keypair.fromPublicKey(inner.source);
    if (inner.source !== t.source_account) problems.push(`envelope source ${inner.source} differs from ${t.source_account}`);
    const innerHash = Buffer.from(inner.hash());
    if (!inner.signatures.some((s) => { try { return signer.verify(innerHash, sigBytes(s)); } catch { return false; } })) problems.push('no valid signature from the source account');
    const m = inner.memo;
    const memoEnv = m.type === 'hash' ? Buffer.from(m.value).toString('base64') : m.type === 'text' ? (typeof m.value === 'string' ? m.value : Buffer.from(m.value).toString('utf8')) : null;
    if ((memoEnv ?? null) !== (t.memo ?? null)) problems.push(`memo in envelope (${memoEnv}) differs from saved memo (${t.memo})`);
    if (m.type === 'hash') {
      const root = Buffer.from(m.value).toString('hex');
      const row = evidence.split('\n').find((l) => l.includes(t.hash));
      const quoted = row && row.match(/merkle root `([0-9a-f]{64})`/);
      t._root = root;
      if (quoted && quoted[1] !== root) problems.push(`memo root ${root} differs from the root quoted in the evidence pages (${quoted[1]})`);
    }
  }
  if (!t.successful) problems.push('Horizon reported the transaction as unsuccessful');
  if (problems.length) bad++;
  const what = t._root ? `anchor root ${t._root.slice(0, 16)}…` : t.memo_type === 'text' ? `memo ${t.memo}` : t.operations.map((o) => o.type).join(',');
  console.log(`${problems.length ? 'FAIL' : 'OK  '}  ${t.hash.slice(0, 16)}…  ledger ${t.ledger}  ${what}${problems.length ? '\n      ' + problems.join('\n      ') : ''}`);
}
console.log(`\n${snap.transactions.length - bad} of ${snap.transactions.length} saved testnet transactions verified offline (snapshot taken ${snap.snapshotAt}).`);
if (snap.missing?.length) console.log(`${snap.missing.length} transaction(s) were already missing from testnet when the snapshot was taken.`);
if (bad || snap.missing?.length) process.exitCode = 1;
