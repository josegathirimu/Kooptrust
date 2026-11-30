// Creates the audit event (hash commitment) for a posted ledger transaction.
import { SCHEMA_VERSION, buildCanonicalEvent, hashEvent } from './canonical.js';

export async function recordAuditEvent(db, tenantId, txId) {
  const t = await db.one('SELECT * FROM ledger_transactions WHERE id = $1 AND tenant_id = $2', [txId, tenantId]);
  const lines = await db.all('SELECT * FROM journal_lines WHERE tx_id = $1 ORDER BY line_no', [txId]);
  const eventHash = hashEvent(buildCanonicalEvent(t, lines));
  await db.run(`INSERT INTO audit_events(tx_id, tenant_id, schema_version, event_hash, anchor_status, created_at)
                VALUES ($1,$2,$3,$4,'PENDING',$5) ON CONFLICT (tx_id) DO NOTHING`,
  [txId, tenantId, SCHEMA_VERSION, eventHash, new Date().toISOString()]);
  return eventHash;
}
