// Verification routine: detects when a source record no longer matches its committed proof.
//
//   Check 1  SOURCE   Re-hash the record as it is in the database NOW and compare with the hash committed at posting.
//   Check 2  PROOF    Walk the Merkle inclusion proof from the RE-COMPUTED hash to the batch root.
//   Check 3  CHAIN    Read the anchoring transaction from Stellar testnet and compare its memo with that root.
//
// Because check 2 starts from the re-computed hash and check 3 reads the root from the public network,
// editing the database (even editing the stored hash as well) cannot make a changed record verify.
import { getTransaction, TYPES } from '../ledger/ledger.js';
import { hashTransaction, SCHEMA_VERSION } from './canonical.js';
import { rootFromProof } from './merkle.js';
import { config } from '../config.js';

export async function verifyTransaction(db, gateway, tenantId, txId, { checkChain = true } = {}) {
  const t = await getTransaction(db, tenantId, txId);
  if (!t) return { status: 'NOT_FOUND', checks: [] };
  const ev = await db.one('SELECT * FROM audit_events WHERE tx_id = $1', [txId]);
  const batch = ev?.batch_id ? await db.one('SELECT * FROM anchor_batches WHERE id = $1', [ev.batch_id]) : null;
  const checks = [];

  const recomputed = hashTransaction(t);
  const sourceOk = !!ev && recomputed === ev.event_hash;
  checks.push({
    id: 'SOURCE', ok: sourceOk, label: 'Record matches its committed hash',
    detail: sourceOk
      ? 'The record in the database produces the same hash that was committed when it was posted.'
      : 'The record has been changed since it was posted: its hash no longer matches the committed hash.',
    expected: ev?.event_hash ?? null, actual: recomputed,
  });

  let proofOk = null, chainOk = null, chainTx = null, chainError = null;
  if (batch) {
    const proof = JSON.parse(ev.proof_json || '[]');
    const root = rootFromProof(recomputed, proof);
    proofOk = root === batch.merkle_root;
    checks.push({
      id: 'PROOF', ok: proofOk, label: 'Inclusion proof leads to the anchored batch root',
      detail: proofOk ? `Merkle proof (${proof.length} step${proof.length === 1 ? '' : 's'}) resolves to the batch root.`
        : 'The Merkle proof computed from the current record does not lead to the batch root.',
      expected: batch.merkle_root, actual: root,
    });

    if (checkChain && batch.stellar_tx_hash && batch.status === 'ANCHORED') {
      try {
        chainTx = await gateway.getTransaction(batch.stellar_tx_hash);
        chainOk = !!chainTx && chainTx.successful && chainTx.memoHex === root;
        checks.push({
          id: 'CHAIN', ok: chainOk, label: 'Root is anchored on Stellar testnet',
          detail: !chainTx ? 'The anchoring transaction was not found on Stellar testnet.'
            : chainOk ? `Stellar testnet transaction memo equals the root (ledger ${chainTx.ledger}).`
              : 'The root computed from the current record does not equal the memo stored on Stellar testnet.',
          expected: chainTx?.memoHex ?? null, actual: root,
        });
      } catch (err) {
        chainError = String(err?.message || err);
        checks.push({ id: 'CHAIN', ok: null, label: 'Root is anchored on Stellar testnet', detail: 'Could not reach Stellar testnet. Try again.' });
      }
    }
  }

  let status;
  if (!sourceOk || proofOk === false || chainOk === false) status = 'MISMATCH';
  else if (!batch || batch.status !== 'ANCHORED') status = ev?.anchor_status === 'FAILED' ? 'ANCHOR_FAILED' : 'PENDING';
  else if (chainError) status = 'CHAIN_UNAVAILABLE';
  else if (!checkChain) status = 'VERIFIED_OFFLINE';
  else status = 'VERIFIED';

  return {
    status, checks, schema: ev?.schema_version ?? SCHEMA_VERSION,
    transaction: { id: t.id, receiptNo: t.receipt_no, type: t.type, typeLabel: TYPES[t.type], amountMinor: t.amount_minor, currency: t.currency, method: t.method, postedAt: t.posted_at },
    anchor: batch ? {
      batchId: batch.id, status: batch.status, merkleRoot: batch.merkle_root, leafCount: batch.leaf_count, leafIndex: ev.leaf_index,
      network: batch.network, stellarTxHash: batch.stellar_tx_hash, stellarLedger: batch.stellar_ledger, anchoredAt: batch.anchored_at,
      explorerUrl: batch.stellar_tx_hash ? config.stellar.explorerTx(batch.stellar_tx_hash) : null,
    } : null,
    checkedAt: new Date().toISOString(),
  };
}

/** Everything an external auditor needs to re-verify a record without trusting this application. */
export async function proofPack(db, tenantId, txId) {
  const t = await getTransaction(db, tenantId, txId);
  if (!t) return null;
  const ev = await db.one('SELECT * FROM audit_events WHERE tx_id = $1', [txId]);
  const batch = ev?.batch_id ? await db.one('SELECT * FROM anchor_batches WHERE id = $1', [ev.batch_id]) : null;
  return {
    note: 'Stellar TESTNET. Contains no member names or contact details.',
    howToVerify: [
      'event_hash = SHA-256(canonical JSON of the audit event: keys sorted, no whitespace)',
      'leaf = SHA-256(0x00 || event_hash); node = SHA-256(0x01 || left || right); apply proof steps in order',
      'the resulting root must equal the MemoHash of the Stellar testnet transaction below',
    ],
    schema: ev?.schema_version, receiptNo: t.receipt_no, eventHash: ev?.event_hash,
    proof: ev?.proof_json ? JSON.parse(ev.proof_json) : null,
    merkleRoot: batch?.merkle_root ?? null, network: batch?.network ?? null,
    stellarTxHash: batch?.stellar_tx_hash ?? null, stellarLedger: batch?.stellar_ledger ?? null,
    explorerUrl: batch?.stellar_tx_hash ? config.stellar.explorerTx(batch.stellar_tx_hash) : null,
  };
}
