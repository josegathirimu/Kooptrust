// Payment intents: the lifecycle of one test-asset payment for a contribution or a loan repayment.
//
//   AWAITING_PAYMENT -> PENDING_CONFIRMATION -> CONFIRMED (ledger posted, then anchored separately)
//   exceptions (never silently credited): UNDERPAID, OVERPAID, LATE, WRONG_ASSET, EXPIRED, FAILED,
//                                         LEDGER_EXCEPTION, REFUND_DUE
import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { logActivity } from '../db.js';
import { loanBalance } from '../ledger/ledger.js';
import { randomCode } from '../auth/security.js';
import { quote } from './ramp-mock.js';
import { fromStroops } from '../stellar/amounts.js';

export const EXCEPTION_STATES = ['UNDERPAID', 'OVERPAID', 'LATE', 'WRONG_ASSET', 'LEDGER_EXCEPTION'];
export const DELAY_THRESHOLD_MS = 60_000;

export class PaymentError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const now = () => new Date().toISOString();
// Unique payment reference carried in the Stellar transaction memo (memo text, max 28 bytes). No PII.
const newMemo = () => `KT-${randomCode(10)}`;

export async function createIntent(db, gateway, { tenantId, memberId, purpose, loanId = null, amountMinor }) {
  if (!gateway?.ready) throw new PaymentError('NOT_CONFIGURED', 'Stellar payments are not available right now.');
  if (!['CONTRIBUTION', 'LOAN_REPAYMENT'].includes(purpose)) throw new PaymentError('BAD_PURPOSE', 'Unknown payment purpose.');
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new PaymentError('BAD_AMOUNT', 'Enter an amount greater than zero.');
  const tenant = await db.one('SELECT * FROM tenants WHERE id = $1', [tenantId]);
  const member = await db.one('SELECT * FROM members WHERE id = $1 AND tenant_id = $2', [memberId, tenantId]);
  if (!tenant || !member) throw new PaymentError('NO_MEMBER', 'Member not found.');
  if (!tenant.crypto_enabled || !tenant.treasury_public_key) throw new PaymentError('CRYPTO_DISABLED', 'Your cooperative has not enabled crypto payments.');
  if (purpose === 'LOAN_REPAYMENT') {
    const loan = await db.one('SELECT id FROM loans WHERE id = $1 AND member_id = $2 AND tenant_id = $3', [loanId, memberId, tenantId]);
    if (!loan) throw new PaymentError('NO_LOAN', 'Loan not found for this member.');
    if (amountMinor > await loanBalance(db, tenantId, loanId)) throw new PaymentError('OVER_REPAYMENT', 'Amount is more than the outstanding loan balance.');
  }

  const q = quote(amountMinor, { rate: tenant.ramp_rate_minor_per_asset, feeMinor: tenant.ramp_fee_minor });
  const id = randomUUID();
  const t = now();
  await db.run(`INSERT INTO payment_intents
    (id, tenant_id, member_id, purpose, loan_id, amount_minor, currency, asset_code, asset_issuer, asset_amount_stroops,
     rate_minor_per_asset, fee_minor, destination, memo, network, quote_id, quote_expires_at, status, created_at, updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'AWAITING_PAYMENT',$18,$18)`,
  [id, tenantId, memberId, purpose, purpose === 'LOAN_REPAYMENT' ? loanId : null, amountMinor, tenant.currency,
    config.asset.code, gateway.issuerPublicKey, q.assetStroops, q.rateMinorPerAsset, q.feeMinor,
    tenant.treasury_public_key, newMemo(), config.stellar.network, q.quoteId, q.expiresAt, t]);
  await logActivity(db, { tenantId, actor: `member:${member.member_no}`, action: 'PAYMENT_INTENT_CREATED', entity: 'payment_intent', entityId: id, detail: { purpose, amountMinor } });
  return getIntent(db, tenantId, id);
}

export function decorate(i) {
  if (!i) return null;
  const pendingMs = Date.now() - new Date(i.updated_at).getTime();
  return {
    ...i,
    asset_amount: fromStroops(i.asset_amount_stroops),
    received_amount: i.received_stroops == null ? null : fromStroops(i.received_stroops),
    is_exception: EXCEPTION_STATES.includes(i.status),
    delayed: i.status === 'PENDING_CONFIRMATION' && pendingMs > DELAY_THRESHOLD_MS,
    explorer_url: i.stellar_tx_hash ? config.stellar.explorerTx(i.stellar_tx_hash) : null,
  };
}

export const getIntent = async (db, tenantId, id) => decorate(await db.one('SELECT * FROM payment_intents WHERE id = $1 AND tenant_id = $2', [id, tenantId]));

export async function listIntents(db, tenantId, { memberId = null } = {}) {
  const rows = await db.all('SELECT * FROM payment_intents WHERE tenant_id = $1 AND ($2::uuid IS NULL OR member_id = $2) ORDER BY created_at DESC LIMIT 200', [tenantId, memberId]);
  return rows.map(decorate);
}

const COLUMNS = new Set(['status_reason', 'stellar_tx_hash', 'received_stroops', 'payer_account', 'ledger_tx_id', 'resolution', 'resolved_by', 'resolved_reason',
  'quote_id', 'quote_expires_at', 'asset_amount_stroops', 'rate_minor_per_asset', 'fee_minor']);

export async function setStatus(db, id, status, fields = {}) {
  const cols = { status, updated_at: now(), ...fields };
  const keys = Object.keys(cols);
  for (const k of keys) if (k !== 'status' && k !== 'updated_at' && !COLUMNS.has(k)) throw new Error(`Unexpected column ${k}`);
  await db.run(`UPDATE payment_intents SET ${keys.map((k, n) => `${k} = $${n + 1}`).join(', ')} WHERE id = $${keys.length + 1}`, [...keys.map((k) => cols[k]), id]);
}

/** The member's wallet says a payment was submitted; we now wait for testnet confirmation. */
export async function markSubmitted(db, tenantId, id, txHash = null) {
  const i = await getIntent(db, tenantId, id);
  if (!i) throw new PaymentError('NOT_FOUND', 'Payment not found.');
  if (txHash != null && !/^[0-9a-f]{64}$/i.test(String(txHash))) throw new PaymentError('INVALID_REFERENCE', 'That is not a valid Stellar transaction hash.');
  if (i.status !== 'AWAITING_PAYMENT') return i; // already progressed (e.g. the watcher got there first)
  await setStatus(db, id, 'PENDING_CONFIRMATION', txHash ? { stellar_tx_hash: String(txHash).toLowerCase(), status_reason: null } : { status_reason: null });
  return getIntent(db, tenantId, id);
}

export async function failIntent(db, tenantId, id, reason) {
  const i = await getIntent(db, tenantId, id);
  if (!i || !['AWAITING_PAYMENT', 'PENDING_CONFIRMATION'].includes(i.status)) return i;
  await setStatus(db, id, 'FAILED', { status_reason: String(reason).slice(0, 300) });
  await logActivity(db, { tenantId, actor: 'system:payment-service', action: 'PAYMENT_FAILED', entity: 'payment_intent', entityId: id, detail: String(reason).slice(0, 300) });
  return getIntent(db, tenantId, id);
}

/** Unpaid quotes past their expiry become EXPIRED. A payment that arrives afterwards is flagged LATE. */
export async function expireStale(db, at = now()) {
  return db.run(`UPDATE payment_intents SET status = 'EXPIRED', status_reason = 'The quote expired before a payment was seen.', updated_at = $1
                 WHERE status = 'AWAITING_PAYMENT' AND quote_expires_at < $1`, [at]);
}

/** New quote for an unpaid intent (same reference/memo, fresh rate, amount and expiry). */
export async function refreshQuote(db, tenantId, id) {
  const i = await getIntent(db, tenantId, id);
  if (!i) throw new PaymentError('NOT_FOUND', 'Payment not found.');
  if (!['AWAITING_PAYMENT', 'EXPIRED', 'FAILED'].includes(i.status)) throw new PaymentError('BAD_STATE', 'This payment can no longer be re-quoted.');
  const tenant = await db.one('SELECT ramp_rate_minor_per_asset, ramp_fee_minor FROM tenants WHERE id = $1', [tenantId]);
  const q = quote(i.amount_minor, { rate: tenant.ramp_rate_minor_per_asset, feeMinor: tenant.ramp_fee_minor });
  await setStatus(db, id, 'AWAITING_PAYMENT', {
    quote_id: q.quoteId, quote_expires_at: q.expiresAt, asset_amount_stroops: q.assetStroops,
    rate_minor_per_asset: q.rateMinorPerAsset, fee_minor: q.feeMinor, status_reason: null, stellar_tx_hash: null,
  });
  return getIntent(db, tenantId, id);
}
