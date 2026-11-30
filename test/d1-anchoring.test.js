// Deliverable 1 - record hashing, anchoring and tamper detection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, NG, KE, MUSA, WANJIRU, count } from './helpers.js';
import { postTransaction, reverseTransaction, memberBalance, getTransaction } from '../src/ledger/ledger.js';
import { canonicalize, hashEvent, buildCanonicalEvent, hashTransaction } from '../src/audit/canonical.js';
import { buildMerkleTree, verifyProof } from '../src/audit/merkle.js';
import { anchorOutstanding, createBatch, submitBatch, anchorStats } from '../src/audit/anchor-service.js';
import { verifyTransaction, proofPack } from '../src/audit/verify.js';

const deposit = (db, key, amountMinor = 250_000, tenantId = NG, memberId = MUSA) => postTransaction(db, {
  tenantId, type: 'DEPOSIT', memberId, amountMinor, method: 'CASH', recordedBy: 'Teller', idempotencyKey: key,
});
const verify = (db, gw, id, tenantId = NG) => verifyTransaction(db, gw, tenantId, id);

test('canonical JSON is independent of key order and the hash is deterministic', () => {
  assert.equal(canonicalize({ b: 1, a: [{ d: null, c: 'x' }] }), '{"a":[{"c":"x","d":null}],"b":1}');
  assert.equal(hashEvent({ a: 1, b: 2 }), hashEvent({ b: 2, a: 1 }));
  assert.notEqual(hashEvent({ a: 1, b: 2 }), hashEvent({ a: 1, b: 3 }));
});

test('Merkle proofs verify for every leaf and fail for a foreign leaf (1..9 leaves)', () => {
  for (let n = 1; n <= 9; n++) {
    const leaves = Array.from({ length: n }, (_, i) => hashEvent({ i, n }));
    const { root, proofs } = buildMerkleTree(leaves);
    leaves.forEach((leaf, i) => assert.ok(verifyProof(leaf, proofs[i], root), `leaf ${i} of ${n}`));
    assert.equal(verifyProof(hashEvent({ evil: true }), proofs[0], root), false);
  }
});

test('every posted transaction gets exactly one audit event; balances come from the ledger', async (t) => {
  const { db } = await setup(t);
  const before = await memberBalance(db, NG, MUSA);
  await deposit(db, 'k1');
  assert.equal(await memberBalance(db, NG, MUSA), before + 250_000);
  assert.equal(await count(db, 'ledger_transactions'), await count(db, 'audit_events'));
  assert.ok((await anchorStats(db, NG)).reconciled);
});

test('posting is idempotent, including two concurrent requests with the same key', async (t) => {
  const { db } = await setup(t);
  const before = await memberBalance(db, NG, MUSA);
  const [a, b] = await Promise.all([deposit(db, 'same-key'), deposit(db, 'same-key')]);
  const c = await deposit(db, 'same-key');
  assert.equal(a.id, b.id);
  assert.equal(c.id, a.id);
  assert.equal(c.duplicate, true);
  assert.equal(await count(db, 'ledger_transactions', 'idempotency_key = $1', ['same-key']), 1);
  assert.equal(await memberBalance(db, NG, MUSA), before + 250_000);
});

test('concurrent withdrawals cannot overdraw a member account', async (t) => {
  const { db } = await setup(t);
  const bal = await memberBalance(db, NG, MUSA);
  const w = (k) => postTransaction(db, { tenantId: NG, type: 'WITHDRAWAL', memberId: MUSA, amountMinor: bal, method: 'CASH', idempotencyKey: k });
  const results = await Promise.allSettled([w('w1'), w('w2'), w('w3')]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'INSUFFICIENT_FUNDS'));
  assert.equal(await memberBalance(db, NG, MUSA), 0);
});

test('anchoring commits a batch root on (fake) testnet and each record verifies', async (t) => {
  const { db, gw } = await setup(t);
  const tx = await deposit(db, 'k1');
  const results = await anchorOutstanding(db, gw);
  assert.ok(results.every((r) => r.status === 'ANCHORED'));
  assert.equal((await anchorStats(db, NG)).pending, 0);

  const v = await verify(db, gw, tx.id);
  assert.equal(v.status, 'VERIFIED');
  assert.deepEqual(v.checks.map((c) => [c.id, c.ok]), [['SOURCE', true], ['PROOF', true], ['CHAIN', true]]);
  assert.match(v.anchor.stellarTxHash, /^[0-9a-f]{64}$/);
});

test('each cooperative gets its own anchor batch (records are never mixed across tenants)', async (t) => {
  const { db, gw } = await setup(t);
  await deposit(db, 'ng'); await deposit(db, 'ke', 50_000, KE, WANJIRU);
  await anchorOutstanding(db, gw);
  const batches = await db.all('SELECT tenant_id, leaf_count FROM anchor_batches');
  assert.equal(batches.length, 2);
  for (const b of batches) assert.equal(b.leaf_count, await count(db, 'ledger_transactions', 'tenant_id = $1', [b.tenant_id]));
  assert.equal(await count(db, 'audit_events e JOIN anchor_batches b ON b.id = e.batch_id', 'e.tenant_id != b.tenant_id'), 0);
});

test('TAMPER DETECTION: changing the amount of an anchored record makes verification fail', async (t) => {
  const { db, gw } = await setup(t);
  const tx = await deposit(db, 'k1');
  await anchorOutstanding(db, gw);
  await db.run('UPDATE ledger_transactions SET amount_minor = amount_minor + 100000 WHERE id = $1', [tx.id]);

  const v = await verify(db, gw, tx.id);
  assert.equal(v.status, 'MISMATCH');
  assert.equal(v.checks.find((c) => c.id === 'SOURCE').ok, false);
  assert.equal(v.checks.find((c) => c.id === 'CHAIN').ok, false);
});

test('TAMPER DETECTION: changing a journal line, the member, the date or the reference is detected', async (t) => {
  const { db, gw } = await setup(t);
  const ids = [];
  for (const k of ['a', 'b', 'c', 'd']) ids.push((await deposit(db, k)).id);
  await anchorOutstanding(db, gw);
  await db.run('UPDATE journal_lines SET credit_minor = 1 WHERE tx_id = $1 AND line_no = 2', [ids[0]]);
  await db.run('UPDATE ledger_transactions SET member_id = $1 WHERE id = $2', [(await db.one("SELECT id FROM members WHERE tenant_id = $1 AND id != $2 LIMIT 1", [NG, MUSA])).id, ids[1]]);
  await db.run("UPDATE ledger_transactions SET posted_at = posted_at - interval '1 day' WHERE id = $1", [ids[2]]);
  await db.run("UPDATE ledger_transactions SET reference = 'edited' WHERE id = $1", [ids[3]]);
  for (const id of ids) assert.equal((await verify(db, gw, id)).status, 'MISMATCH');
});

test('TAMPER DETECTION: an attacker who also rewrites the stored hash is still caught by the on-chain root', async (t) => {
  const { db, gw } = await setup(t);
  const tx = await deposit(db, 'k1');
  await anchorOutstanding(db, gw);
  await db.run('UPDATE ledger_transactions SET amount_minor = 999 WHERE id = $1', [tx.id]);
  await db.run('UPDATE audit_events SET event_hash = $1 WHERE tx_id = $2', [hashTransaction(await getTransaction(db, NG, tx.id)), tx.id]);

  const v = await verify(db, gw, tx.id);
  assert.equal(v.checks.find((c) => c.id === 'SOURCE').ok, true, 'local hash was forged to match');
  assert.equal(v.checks.find((c) => c.id === 'PROOF').ok, false);
  assert.equal(v.status, 'MISMATCH');
});

test('untouched records in the same batch still verify after another record is tampered with', async (t) => {
  const { db, gw } = await setup(t);
  const a = await deposit(db, 'k1'); const b = await deposit(db, 'k2');
  await anchorOutstanding(db, gw);
  await db.run('UPDATE ledger_transactions SET amount_minor = 5 WHERE id = $1', [a.id]);
  assert.equal((await verify(db, gw, b.id)).status, 'VERIFIED');
});

test('PRIVACY: nothing sent on-chain contains personal data - only a 32-byte root', async (t) => {
  const { db, gw } = await setup(t);
  const tx = await deposit(db, 'k1');
  await anchorOutstanding(db, gw);
  for (const rec of gw.txs.values()) {
    assert.match(rec.memoHex, /^[0-9a-f]{64}$/);
    assert.equal(/Musa|Ibrahim|\+234|UNI-0001/.test(JSON.stringify(rec)), false);
    assert.equal(JSON.stringify(rec).includes(MUSA), false);
  }
  const pack = JSON.stringify(await proofPack(db, NG, tx.id));
  assert.equal(/Musa|Ibrahim|\+234/.test(pack), false, 'proof pack must not expose names or phone numbers');
  const full = await getTransaction(db, NG, tx.id);
  assert.equal(/Musa|Ibrahim|\+234/.test(JSON.stringify(buildCanonicalEvent(full, full.lines))), false, 'hash pre-image uses opaque ids, not names');
});

test('FAILURE: a rejected anchor leaves the ledger untouched, shows FAILED, and a retry succeeds', async (t) => {
  const { db, gw } = await setup(t);
  const tx = await deposit(db, 'k1');
  await anchorOutstanding(db, gw, KE);                         // keep the other cooperative out of the way
  const ledgerRows = await count(db, 'ledger_transactions');
  gw.failNext = { definitive: true };
  const first = await anchorOutstanding(db, gw, NG);
  assert.equal(first[0].status, 'FAILED');
  assert.equal((await verify(db, gw, tx.id)).status, 'ANCHOR_FAILED');
  assert.equal(await count(db, 'ledger_transactions'), ledgerRows, 'anchoring failure never touches ledger postings');

  const retry = await anchorOutstanding(db, gw, NG);
  assert.equal(retry[0].status, 'ANCHORED');
  assert.equal((await verify(db, gw, tx.id)).status, 'VERIFIED');
  assert.equal(await count(db, 'ledger_transactions'), ledgerRows);
});

test('IDEMPOTENT RETRY: a lost response does not anchor the same root twice', async (t) => {
  const { db, gw } = await setup(t);
  await deposit(db, 'k1');
  const batchId = await createBatch(db, NG);
  gw.loseNextResponse = true;                       // tx lands on-chain but we see a timeout
  assert.equal((await submitBatch(db, gw, batchId)).status, 'FAILED');
  const onChain = gw.txs.size;
  const again = await submitBatch(db, gw, batchId);
  assert.equal(again.status, 'ANCHORED');
  assert.equal(again.recovered, true);
  assert.equal(gw.txs.size, onChain, 'no second anchor transaction was submitted');
});

test('pending records report PENDING and still detect local tampering before anchoring', async (t) => {
  const { db, gw } = await setup(t);
  const tx = await deposit(db, 'k1');
  assert.equal((await verify(db, gw, tx.id)).status, 'PENDING');
  await db.run('UPDATE ledger_transactions SET amount_minor = 1 WHERE id = $1', [tx.id]);
  assert.equal((await verify(db, gw, tx.id)).status, 'MISMATCH');
});

test('Stellar unavailable: verification reports CHAIN_UNAVAILABLE instead of a false result', async (t) => {
  const { db, gw } = await setup(t);
  const tx = await deposit(db, 'k1');
  await anchorOutstanding(db, gw);
  gw.offline = true;
  assert.equal((await verify(db, gw, tx.id)).status, 'CHAIN_UNAVAILABLE');
});

test('reversal is a new linked entry with its own audit event; the original is kept and cannot be reversed twice', async (t) => {
  const { db, gw } = await setup(t);
  const before = await memberBalance(db, NG, MUSA);
  const tx = await deposit(db, 'k1');
  const r = await reverseTransaction(db, NG, tx.id, { reason: 'Wrong member', recordedBy: 'Treasurer' });
  const again = await reverseTransaction(db, NG, tx.id, { reason: 'Wrong member', recordedBy: 'Treasurer' });
  assert.equal(r.reverses_id, tx.id);
  assert.equal(again.id, r.id);
  assert.equal(await memberBalance(db, NG, MUSA), before);
  assert.ok(await getTransaction(db, NG, tx.id), 'original still exists');
  await anchorOutstanding(db, gw);
  assert.equal((await verify(db, gw, tx.id)).status, 'VERIFIED');
  assert.equal((await verify(db, gw, r.id)).status, 'VERIFIED');
});
