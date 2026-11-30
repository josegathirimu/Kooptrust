// Double-entry ledger - the operational system of record.
// Balances are always derived from posted journal lines. Nothing is deleted; corrections are reversals.
import { randomUUID, randomBytes } from 'node:crypto';
import { isUniqueViolation } from '../db.js';
import { recordAuditEvent } from '../audit/events.js';

export const CHART = {
  '1000': { name: 'Cash on hand', kind: 'asset' },
  '1010': { name: 'Bank account', kind: 'asset' },
  '1020': { name: 'Mobile money float', kind: 'asset' },
  '1100': { name: 'Digital-asset clearing (Stellar testnet)', kind: 'asset' },
  '1200': { name: 'Loans receivable', kind: 'asset' },
  '2000': { name: 'Member savings', kind: 'liability' },
  '2010': { name: 'Member shares', kind: 'liability' },
};

export const METHODS = {
  CASH: { label: 'Cash at office', account: '1000' },
  BANK_TRANSFER: { label: 'Bank transfer', account: '1010' },
  MOBILE_MONEY: { label: 'Mobile money', account: '1020' },
  STELLAR_TESTNET: { label: 'Stellar testnet asset', account: '1100' },
  OPENING_BALANCE: { label: 'Opening balance (migrated)', account: '1000' },
};

export const TYPES = {
  DEPOSIT: 'Savings deposit',
  CONTRIBUTION: 'Monthly contribution',
  SHARE_PURCHASE: 'Share purchase',
  WITHDRAWAL: 'Withdrawal',
  LOAN_DISBURSEMENT: 'Loan disbursement',
  LOAN_REPAYMENT: 'Loan repayment',
  REVERSAL: 'Reversal',
};
export const TELLER_TYPES = ['DEPOSIT', 'CONTRIBUTION', 'SHARE_PURCHASE', 'WITHDRAWAL', 'LOAN_REPAYMENT'];
export const TELLER_METHODS = ['CASH', 'BANK_TRANSFER', 'MOBILE_MONEY'];

export class LedgerError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function buildLines({ type, memberId, loanId, amountMinor, method }) {
  const asset = METHODS[method]?.account;
  if (!asset) throw new LedgerError('BAD_METHOD', `Unknown payment method: ${method}`);
  const m = { memberId }, l = { memberId, loanId };
  switch (type) {
    case 'DEPOSIT':
    case 'CONTRIBUTION': return [{ account: asset, debit: amountMinor }, { account: '2000', credit: amountMinor, ...m }];
    case 'SHARE_PURCHASE': return [{ account: asset, debit: amountMinor }, { account: '2010', credit: amountMinor, ...m }];
    case 'WITHDRAWAL': return [{ account: '2000', debit: amountMinor, ...m }, { account: asset, credit: amountMinor }];
    case 'LOAN_DISBURSEMENT': return [{ account: '1200', debit: amountMinor, ...l }, { account: asset, credit: amountMinor }];
    case 'LOAN_REPAYMENT': return [{ account: asset, debit: amountMinor }, { account: '1200', credit: amountMinor, ...l }];
    default: throw new LedgerError('BAD_TYPE', `Unknown transaction type: ${type}`);
  }
}

/**
 * Post a financial transaction. Idempotent on (tenant, idempotencyKey): posting the same key twice returns
 * the first posting with `duplicate: true` and never creates a second ledger entry, even under concurrency.
 */
export async function postTransaction(db, input) {
  const {
    tenantId, type, memberId = null, loanId = null, amountMinor, method, reference = null,
    recordedBy = null, recordedByUser = null, idempotencyKey, paymentIntentId = null, settlement = null,
    postedAt = new Date().toISOString(), reversesId = null, lines: presetLines = null,
  } = input;

  if (!idempotencyKey) throw new LedgerError('NO_IDEMPOTENCY_KEY', 'Money operations require an idempotency key.');
  const findExisting = async (q) => {
    const row = await q.one('SELECT id FROM ledger_transactions WHERE tenant_id = $1 AND idempotency_key = $2', [tenantId, idempotencyKey]);
    return row ? { ...(await getTransaction(q, tenantId, row.id)), duplicate: true } : null;
  };
  const existing = await findExisting(db);
  if (existing) return existing;

  if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new LedgerError('BAD_AMOUNT', 'Amount must be a positive whole number of minor units.');

  try {
    return await db.tx(async (t) => {
      // Locking the tenant row serialises receipt numbering; locking the member row serialises balance checks.
      const tenant = await t.one('UPDATE tenants SET receipt_seq = receipt_seq + 1 WHERE id = $1 RETURNING code, currency, receipt_seq', [tenantId]);
      if (!tenant) throw new LedgerError('NO_TENANT', 'Unknown cooperative.');
      if (memberId && !(await t.one('SELECT id FROM members WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [memberId, tenantId]))) {
        throw new LedgerError('NO_MEMBER', 'Member not found in this cooperative.');
      }
      if (loanId && !(await t.one('SELECT id FROM loans WHERE id = $1 AND tenant_id = $2 AND member_id = $3', [loanId, tenantId, memberId]))) {
        throw new LedgerError('NO_LOAN', 'Loan not found for this member.');
      }
      if (type === 'LOAN_REPAYMENT' && !loanId) throw new LedgerError('NO_LOAN', 'Choose the loan this repayment is for.');

      const lines = presetLines || buildLines({ type, memberId, loanId, amountMinor, method });
      const dr = lines.reduce((s, x) => s + (x.debit || 0), 0);
      const cr = lines.reduce((s, x) => s + (x.credit || 0), 0);
      if (dr !== cr) throw new LedgerError('UNBALANCED', 'Journal entry does not balance.');
      if (type === 'WITHDRAWAL' && (await memberBalance(t, tenantId, memberId, '2000')) < amountMinor) {
        throw new LedgerError('INSUFFICIENT_FUNDS', 'Withdrawal is more than the available savings balance.');
      }
      if (type === 'LOAN_REPAYMENT' && (await loanBalance(t, tenantId, loanId)) < amountMinor) {
        throw new LedgerError('OVER_REPAYMENT', 'Repayment is more than the outstanding loan balance.');
      }

      const id = randomUUID();
      const receiptNo = `${tenant.code}-${postedAt.slice(0, 10).replaceAll('-', '')}-${String(tenant.receipt_seq).padStart(4, '0')}`;
      await t.run(`INSERT INTO ledger_transactions
        (id, tenant_id, receipt_no, type, member_id, loan_id, amount_minor, currency, method, reference, recorded_by, recorded_by_user,
         posted_at, idempotency_key, payment_intent_id, reverses_id,
         settlement_network, settlement_tx_hash, settlement_asset, settlement_asset_amount, salt)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
      [id, tenantId, receiptNo, type, memberId, loanId, amountMinor, tenant.currency, method, reference, recordedBy, recordedByUser,
        postedAt, idempotencyKey, paymentIntentId, reversesId,
        settlement?.network ?? null, settlement?.txHash ?? null, settlement?.asset ?? null, settlement?.assetAmount ?? null,
        randomBytes(16).toString('hex')]);
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        await t.run('INSERT INTO journal_lines(tenant_id, tx_id, line_no, account_code, member_id, loan_id, debit_minor, credit_minor) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
          [tenantId, id, i + 1, ln.account, ln.memberId ?? null, ln.loanId ?? null, ln.debit || 0, ln.credit || 0]);
      }
      // Every posted transaction gets its own audit event (hash commitment), anchored asynchronously.
      await recordAuditEvent(t, tenantId, id);
      return { ...(await getTransaction(t, tenantId, id)), duplicate: false };
    });
  } catch (err) {
    // Two requests raced with the same idempotency key: the loser returns the winner's posting.
    if (isUniqueViolation(err)) { const won = await findExisting(db); if (won) return won; }
    throw err;
  }
}

/** A reversal is a NEW linked entry with the lines swapped. The original is never edited or deleted. */
export async function reverseTransaction(db, tenantId, originalId, { reason, recordedBy, recordedByUser = null }) {
  const orig = await getTransaction(db, tenantId, originalId);
  if (!orig) throw new LedgerError('NOT_FOUND', 'Original transaction not found.');
  if (!reason) throw new LedgerError('REASON_REQUIRED', 'A reason is required for a reversal.');
  if (orig.type === 'REVERSAL') throw new LedgerError('BAD_TYPE', 'A reversal cannot itself be reversed.');
  return postTransaction(db, {
    tenantId, type: 'REVERSAL', memberId: orig.member_id, loanId: orig.loan_id,
    amountMinor: orig.amount_minor, method: orig.method, reference: `Reversal of ${orig.receipt_no}: ${reason}`,
    recordedBy, recordedByUser, idempotencyKey: `reversal:${originalId}`, reversesId: originalId,
    lines: orig.lines.map((l) => ({ account: l.account_code, memberId: l.member_id, loanId: l.loan_id, debit: l.credit_minor, credit: l.debit_minor })),
  });
}

export async function getTransaction(db, tenantId, id) {
  const t = await db.one('SELECT * FROM ledger_transactions WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
  if (!t) return null;
  t.lines = await db.all('SELECT * FROM journal_lines WHERE tx_id = $1 ORDER BY line_no', [id]);
  return t;
}

/** Receipt numbers are globally unique (prefixed with the cooperative code), so no tenant is needed here. */
export async function getTransactionByReceipt(db, receiptNo) {
  const row = await db.one('SELECT id, tenant_id FROM ledger_transactions WHERE receipt_no = $1', [String(receiptNo).trim().toUpperCase()]);
  return row ? getTransaction(db, row.tenant_id, row.id) : null;
}

export async function memberBalance(db, tenantId, memberId, accountCode = '2000') {
  return (await db.one('SELECT COALESCE(SUM(credit_minor - debit_minor), 0)::bigint AS b FROM journal_lines WHERE tenant_id = $1 AND member_id = $2 AND account_code = $3', [tenantId, memberId, accountCode])).b;
}

export async function loanBalance(db, tenantId, loanId) {
  return (await db.one("SELECT COALESCE(SUM(debit_minor - credit_minor), 0)::bigint AS b FROM journal_lines WHERE tenant_id = $1 AND loan_id = $2 AND account_code = '1200'", [tenantId, loanId])).b;
}

export async function accountBalances(db, tenantId) {
  const rows = await db.all('SELECT account_code, SUM(debit_minor)::bigint AS dr, SUM(credit_minor)::bigint AS cr FROM journal_lines WHERE tenant_id = $1 GROUP BY account_code', [tenantId]);
  return Object.entries(CHART).map(([code, a]) => {
    const r = rows.find((x) => x.account_code === code) || { dr: 0, cr: 0 };
    return { code, name: a.name, kind: a.kind, balance_minor: a.kind === 'asset' ? r.dr - r.cr : r.cr - r.dr };
  });
}
