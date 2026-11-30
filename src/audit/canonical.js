// Canonical, versioned audit event + hashing.
//
// PROOF FORMAT (kooptrust.audit-event/v1)
//   1. Build the canonical event object below from the posted ledger transaction and its journal lines.
//   2. Serialise it as canonical JSON: keys sorted, no whitespace, UTF-8.
//   3. event_hash = SHA-256(canonical JSON)  -> 32 bytes, stored as hex.
//   4. event hashes are batched into a Merkle tree (see merkle.js); only the 32-byte ROOT goes on-chain.
//
// PRIVACY: the event is hashed off-chain. Names, phone numbers, IDs and KYC data are never part of
// on-chain data. Member/loan references inside the pre-image are opaque internal UUIDs, and every event
// carries a random 128-bit salt so the hash cannot be brute-forced from guessable values.
import { createHash } from 'node:crypto';

export const SCHEMA_VERSION = 'kooptrust.audit-event/v1';

export function buildCanonicalEvent(t, lines) {
  return {
    schema: SCHEMA_VERSION,
    tenantId: t.tenant_id,
    txId: t.id,
    receiptNo: t.receipt_no,
    type: t.type,
    memberRef: t.member_id ?? null,
    loanRef: t.loan_id ?? null,
    amountMinor: t.amount_minor,
    currency: t.currency,
    method: t.method,
    reference: t.reference ?? null,
    recordedBy: t.recorded_by ?? null,
    postedAt: t.posted_at,
    reversesTxId: t.reverses_id ?? null,
    settlement: t.settlement_tx_hash
      ? { network: t.settlement_network, txHash: t.settlement_tx_hash, asset: t.settlement_asset, assetAmount: t.settlement_asset_amount }
      : null,
    lines: [...lines].sort((a, b) => a.line_no - b.line_no).map((l) => ({
      n: l.line_no, account: l.account_code, memberRef: l.member_id ?? null, loanRef: l.loan_id ?? null,
      debitMinor: l.debit_minor, creditMinor: l.credit_minor,
    })),
    salt: t.salt,
  };
}

export function canonicalize(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
}

export const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

export function hashEvent(event) {
  return sha256Hex(Buffer.from(canonicalize(event), 'utf8'));
}

export function hashTransaction(t, lines = t.lines) {
  return hashEvent(buildCanonicalEvent(t, lines));
}
