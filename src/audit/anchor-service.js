// On-chain audit / anchoring service.
// Its state machine (PENDING -> ANCHORED | FAILED) is completely separate from ledger posting:
// a delayed or failed anchor never changes, duplicates or re-posts a ledger entry.
// Batches are per cooperative, so one tenant's records never share a Merkle tree with another's.
import { randomUUID } from 'node:crypto';
import { logActivity } from '../db.js';
import { config } from '../config.js';
import { buildMerkleTree } from './merkle.js';

const now = () => new Date().toISOString();
const SYSTEM = 'system:anchor-service';

// Anchor submissions share one Stellar account (one sequence number), so they run strictly one at a time.
let chain = Promise.resolve();
const serial = (fn) => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };

/** Group a cooperative's not-yet-batched audit events into one Merkle batch. Returns the batch id or null. */
export function createBatch(db, tenantId, { max = config.jobs.anchorBatchMax } = {}) {
  return db.tx(async (t) => {
    const events = await t.all(`SELECT tx_id, event_hash FROM audit_events
      WHERE tenant_id = $1 AND batch_id IS NULL ORDER BY created_at, tx_id LIMIT $2 FOR UPDATE SKIP LOCKED`, [tenantId, max]);
    if (!events.length) return null;
    const { root, proofs } = buildMerkleTree(events.map((e) => e.event_hash));
    const id = randomUUID();
    await t.run(`INSERT INTO anchor_batches(id, tenant_id, merkle_root, leaf_count, status, network, created_at)
                 VALUES ($1,$2,$3,$4,'SUBMITTED',$5,$6)`, [id, tenantId, root, events.length, config.stellar.network, now()]);
    for (let i = 0; i < events.length; i++) {
      await t.run('UPDATE audit_events SET batch_id = $1, leaf_index = $2, proof_json = $3 WHERE tx_id = $4', [id, i, JSON.stringify(proofs[i]), events[i].tx_id]);
    }
    return id;
  });
}

const markAnchored = (db, batchId, { hash, ledger }) => db.tx(async (t) => {
  await t.run(`UPDATE anchor_batches SET status = 'ANCHORED', stellar_tx_hash = $1, stellar_ledger = $2,
               anchored_at = $3, last_error = NULL, last_error_definitive = false WHERE id = $4`, [hash, ledger ?? null, now(), batchId]);
  await t.run("UPDATE audit_events SET anchor_status = 'ANCHORED' WHERE batch_id = $1", [batchId]);
});

const markFailed = (db, batchId, err) => db.tx(async (t) => {
  await t.run("UPDATE anchor_batches SET status = 'FAILED', last_error = $1, last_error_definitive = $2 WHERE id = $3",
    [String(err?.message || err).slice(0, 500), !!err?.definitive, batchId]);
  await t.run("UPDATE audit_events SET anchor_status = 'FAILED' WHERE batch_id = $1", [batchId]);
});

/**
 * Submit (or safely re-submit) a batch root to Stellar testnet.
 * Idempotent: if an earlier attempt actually reached the network, we adopt that transaction instead of
 * anchoring the same root twice.
 */
export const submitBatch = (db, gateway, batchId) => serial(() => submitBatchNow(db, gateway, batchId));

async function submitBatchNow(db, gateway, batchId) {
  const batch = await db.one('SELECT * FROM anchor_batches WHERE id = $1', [batchId]);
  if (!batch) throw new Error('Anchor batch not found.');
  if (batch.status === 'ANCHORED') return { batchId, status: 'ANCHORED', hash: batch.stellar_tx_hash, alreadyAnchored: true };

  try {
    if (/^[0-9a-f]{64}$/.test(batch.stellar_tx_hash || '')) {
      const prior = await gateway.getTransaction(batch.stellar_tx_hash);
      if (prior?.successful && prior.memoHex === batch.merkle_root) {
        await markAnchored(db, batchId, prior);
        return { batchId, status: 'ANCHORED', hash: prior.hash, recovered: true };
      }
      const ageMs = Date.now() - new Date(batch.submitted_at || 0).getTime();
      const windowMs = (config.stellar.txTimeoutSeconds + 10) * 1000;
      if (!prior && !batch.last_error_definitive && ageMs < windowMs) {
        const wait = Math.ceil((windowMs - ageMs) / 1000);
        return { batchId, status: batch.status, deferred: true, message: `An earlier submission may still be in flight. Safe to retry in ${wait}s.` };
      }
    }

    const built = await gateway.buildAnchorTx(batch.merkle_root);
    // Persist the transaction hash BEFORE submitting so a crash/timeout can be reconciled later.
    await db.run(`UPDATE anchor_batches SET stellar_tx_hash = $1, attempts = attempts + 1, submitted_at = $2,
                  status = 'SUBMITTED', last_error_definitive = false WHERE id = $3`, [built.hash, now(), batchId]);
    const res = await gateway.submitTransaction(built);
    await markAnchored(db, batchId, res);
    await logActivity(db, { tenantId: batch.tenant_id, actor: SYSTEM, action: 'ANCHOR_BATCH_ANCHORED', entity: 'anchor_batch', entityId: batchId, detail: { hash: res.hash, leaves: batch.leaf_count } });
    return { batchId, status: 'ANCHORED', hash: res.hash, ledger: res.ledger };
  } catch (err) {
    await markFailed(db, batchId, err);
    await logActivity(db, { tenantId: batch.tenant_id, actor: SYSTEM, action: 'ANCHOR_BATCH_FAILED', entity: 'anchor_batch', entityId: batchId, detail: String(err?.message || err) });
    return { batchId, status: 'FAILED', error: String(err?.message || err) };
  }
}

/** Anchor everything outstanding (optionally for one cooperative): retry open batches, then batch new events. */
export const anchorOutstanding = (db, gateway, tenantId = null) => serial(async () => {
  const results = [];
  const open = await db.all("SELECT id FROM anchor_batches WHERE status != 'ANCHORED' AND ($1::uuid IS NULL OR tenant_id = $1) ORDER BY created_at", [tenantId]);
  for (const b of open) results.push(await submitBatchNow(db, gateway, b.id));
  const tenants = tenantId ? [{ id: tenantId }] : await db.all('SELECT DISTINCT tenant_id AS id FROM audit_events WHERE batch_id IS NULL');
  for (const t of tenants) {
    let id;
    while ((id = await createBatch(db, t.id))) results.push(await submitBatchNow(db, gateway, id));
  }
  return results;
});

export async function anchorStats(db, tenantId) {
  const by = Object.fromEntries((await db.all('SELECT anchor_status s, COUNT(*)::int n FROM audit_events WHERE tenant_id = $1 GROUP BY anchor_status', [tenantId])).map((r) => [r.s, r.n]));
  const total = (await db.one('SELECT COUNT(*)::int n FROM ledger_transactions WHERE tenant_id = $1', [tenantId])).n;
  const events = (await db.one('SELECT COUNT(*)::int n FROM audit_events WHERE tenant_id = $1', [tenantId])).n;
  return {
    transactions: total, events, anchored: by.ANCHORED || 0, pending: by.PENDING || 0, failed: by.FAILED || 0,
    // Reconciliation: every posted transaction must have exactly one audit event.
    reconciled: total === events,
  };
}
