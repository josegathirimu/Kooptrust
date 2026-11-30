// HTTP API (v1) + admin web static files.
// Every /api/v1 route declares who may call it. Tenant and member scope always come from the
// authenticated session, never from the request body.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { logActivity } from './db.js';
import { postTransaction, reverseTransaction, getTransaction, getTransactionByReceipt, memberBalance, loanBalance, accountBalances, TYPES, METHODS, CHART, TELLER_TYPES, TELLER_METHODS, LedgerError } from './ledger/ledger.js';
import { anchorOutstanding, submitBatch, anchorStats } from './audit/anchor-service.js';
import { verifyTransaction, proofPack } from './audit/verify.js';
import { buildCanonicalEvent } from './audit/canonical.js';
import { createIntent, getIntent, listIntents, refreshQuote, markSubmitted, failIntent, PaymentError, EXCEPTION_STATES } from './payments/intents.js';
import { resolveException } from './payments/processor.js';
import { checkByTxHash } from './payments/watcher.js';
import { registerWallet, walletStatus, activateOnTestnet, mockOnRamp } from './payments/wallet.js';
import { RAMP_PROVIDER } from './payments/ramp-mock.js';
import { fromStroops } from './stellar/amounts.js';
import { can, ROLES, maskPhone } from './auth/security.js';
import { authenticate, sessionView, staffLogin, memberLogin, acceptInvitation, verifyPin, switchMembership, logout, createMember, createInvitation, tenantView, AuthError } from './auth/service.js';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const notFound = (what = 'Record') => new HttpError(404, 'NOT_FOUND', `${what} not found.`);
const uuid = (v, what) => { if (!UUID.test(String(v))) throw notFound(what); return v; };

export function createApp({ db, gateway, publicDir = path.join(config.root, 'public') }) {
  const requireReady = () => { if (!gateway.ready) throw new HttpError(503, 'STELLAR_UNAVAILABLE', 'The Stellar connection is not configured on this server.'); };

  // ---- small in-memory rate limiter for sign-in endpoints ----------------------------------------------
  const hits = new Map();
  const rateLimit = (key, max = 20, windowMs = 60_000) => {
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Wait a minute and try again.');
    list.push(now); hits.set(key, list);
    if (hits.size > 5000) hits.clear();
  };

  // ---- view helpers ----------------------------------------------------------------------------------------
  const TX_SQL = `SELECT t.*, m.full_name, m.member_no, e.anchor_status, e.event_hash, e.batch_id, b.stellar_tx_hash, b.anchored_at, b.status AS batch_status
    FROM ledger_transactions t LEFT JOIN members m ON m.id = t.member_id
    LEFT JOIN audit_events e ON e.tx_id = t.id LEFT JOIN anchor_batches b ON b.id = e.batch_id`;

  const txRow = (r, { staff = true } = {}) => ({
    id: r.id, receiptNo: r.receipt_no, type: r.type, typeLabel: TYPES[r.type],
    ...(staff ? { memberId: r.member_id, memberName: r.full_name ?? null, memberNo: r.member_no ?? null, paymentIntentId: r.payment_intent_id, eventHash: r.event_hash, batchId: r.batch_id } : {}),
    loanId: r.loan_id, amountMinor: r.amount_minor, currency: r.currency, method: r.method, methodLabel: METHODS[r.method]?.label,
    reference: r.reference, recordedBy: r.recorded_by, postedAt: r.posted_at, reversesId: r.reverses_id,
    settlementTxHash: r.settlement_tx_hash, settlementAsset: r.settlement_asset?.split(':')[0] ?? null, settlementAssetAmount: r.settlement_asset_amount,
    settlementUrl: r.settlement_tx_hash ? config.stellar.explorerTx(r.settlement_tx_hash) : null,
    anchorStatus: r.anchor_status, anchoredAt: r.anchored_at ?? null,
    anchorTxHash: r.batch_status === 'ANCHORED' ? r.stellar_tx_hash : null,
    anchorUrl: r.stellar_tx_hash && r.batch_status === 'ANCHORED' ? config.stellar.explorerTx(r.stellar_tx_hash) : null,
  });

  const memberView = async (m, tenantId) => {
    const loans = [];
    for (const l of await db.all('SELECT * FROM loans WHERE member_id = $1 AND tenant_id = $2', [m.id, tenantId])) {
      loans.push({ id: l.id, product: l.product, principalMinor: l.principal_minor, instalmentMinor: l.instalment_minor, nextDue: l.next_due, balanceMinor: await loanBalance(db, tenantId, l.id) });
    }
    return {
      id: m.id, memberNo: m.member_no, fullName: m.full_name, phone: m.phone, status: m.status, joinedAt: m.joined_at, hasWallet: !!m.wallet_public_key,
      savingsMinor: await memberBalance(db, tenantId, m.id, '2000'), sharesMinor: await memberBalance(db, tenantId, m.id, '2010'), loans,
    };
  };

  const intentView = async (i, { staff = true } = {}) => {
    const lt = i.ledger_tx_id ? await db.one(`${TX_SQL} WHERE t.id = $1 AND t.tenant_id = $2`, [i.ledger_tx_id, i.tenant_id]) : null;
    const base = {
      id: i.id, purpose: i.purpose, loanId: i.loan_id, amountMinor: i.amount_minor, currency: i.currency,
      assetCode: i.asset_code, assetIssuer: i.asset_issuer, assetAmount: i.asset_amount, rateMinorPerAsset: i.rate_minor_per_asset, feeMinor: i.fee_minor,
      destination: i.destination, memo: i.memo, network: i.network, quoteId: i.quote_id, quoteExpiresAt: i.quote_expires_at, rampProvider: RAMP_PROVIDER, rampSimulated: true,
      status: i.status, statusReason: i.status_reason, isException: i.is_exception, delayed: i.delayed,
      stellarTxHash: i.stellar_tx_hash, explorerUrl: i.explorer_url, receivedAmount: i.received_amount,
      resolution: i.resolution, createdAt: i.created_at, updatedAt: i.updated_at,
      ledger: lt ? txRow(lt, { staff }) : null,
    };
    if (!staff) return base;
    const m = await db.one('SELECT full_name, member_no FROM members WHERE id = $1', [i.member_id]);
    return { ...base, memberId: i.member_id, memberName: m?.full_name, memberNo: m?.member_no, payerAccount: i.payer_account, resolvedBy: i.resolved_by, resolvedReason: i.resolved_reason };
  };

  const verifyView = (v) => ({
    status: v.status, checkedAt: v.checkedAt, checks: v.checks.map((c) => ({ id: c.id, ok: c.ok, label: c.label, detail: c.detail })),
    anchor: v.anchor ? { stellarTxHash: v.anchor.status === 'ANCHORED' ? v.anchor.stellarTxHash : null, explorerUrl: v.anchor.status === 'ANCHORED' ? v.anchor.explorerUrl : null, anchoredAt: v.anchor.anchoredAt, stellarLedger: v.anchor.stellarLedger } : null,
  });

  // ---- routing ---------------------------------------------------------------------------------------------
  const routes = [];
  /** access: 'public' | 'session' (any signed-in user) | 'member' | a staff permission such as 'teller.post' */
  const on = (method, pattern, access, handler) => routes.push({ method, access, handler, re: new RegExp(`^/api/v1${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`) });

  // ---- sign-in ----------------------------------------------------------------------------------------------
  on('POST', '/auth/staff/login', 'public', async ({ body, ip }) => { rateLimit(`staff:${ip}`); return staffLogin(db, body); });
  on('POST', '/auth/member/login', 'public', async ({ body, ip }) => { rateLimit(`member:${ip}`); return memberLogin(db, body); });
  on('POST', '/auth/member/accept-invitation', 'public', async ({ body, ip }) => { rateLimit(`invite:${ip}`, 10); return acceptInvitation(db, body); });
  on('POST', '/auth/member/verify-pin', 'member', async ({ ctx, body }) => verifyPin(db, ctx, body.pin));
  on('GET', '/auth/session', 'session', async ({ ctx }) => sessionView(db, ctx));
  on('POST', '/auth/switch', 'session', async ({ ctx, body }) => { await switchMembership(db, ctx, uuid(body.membershipId, 'Membership')); return { ok: true }; });
  on('POST', '/auth/logout', 'session', async ({ ctx }) => { await logout(db, ctx); return { ok: true }; });
  on('GET', '/public/countries', 'public', async () => (await db.all("SELECT DISTINCT country, phone_prefix FROM tenants WHERE status = 'ACTIVE' ORDER BY country")).map((r) => ({ country: r.country, phonePrefix: r.phone_prefix })));

  // Public receipt check (design screen G-07). Deliberately returns NO member name or contact data.
  on('GET', '/public/verify/:receiptNo', 'public', async ({ params, ip }) => {
    rateLimit(`verify:${ip}`, 30);
    const t = await getTransactionByReceipt(db, decodeURIComponent(params.receiptNo));
    if (!t) return { status: 'NOT_FOUND' };
    const tenant = await db.one('SELECT name, currency, currency_symbol FROM tenants WHERE id = $1', [t.tenant_id]);
    const v = await verifyTransaction(db, gateway, t.tenant_id, t.id);
    return { ...verifyView(v), cooperative: tenant.name, currency: tenant.currency, symbol: tenant.currency_symbol, receiptNo: t.receipt_no, typeLabel: TYPES[t.type], amountMinor: t.amount_minor, postedAt: t.posted_at, network: 'Stellar testnet' };
  });

  // ---- member mobile app ----------------------------------------------------------------------------------
  const ownTx = async (ctx, id) => {
    const r = await db.one(`${TX_SQL} WHERE t.id = $1 AND t.tenant_id = $2 AND t.member_id = $3`, [uuid(id, 'Transaction'), ctx.tenantId, ctx.memberId]);
    if (!r) throw notFound('Transaction');
    return r;
  };
  const ownIntent = async (ctx, id) => {
    const i = await getIntent(db, ctx.tenantId, uuid(id, 'Payment'));
    if (!i || i.member_id !== ctx.memberId) throw notFound('Payment');
    return i;
  };

  on('GET', '/member/home', 'member', async ({ ctx }) => {
    const m = await db.one('SELECT * FROM members WHERE id = $1 AND tenant_id = $2', [ctx.memberId, ctx.tenantId]);
    const tenant = await db.one('SELECT * FROM tenants WHERE id = $1', [ctx.tenantId]);
    const plan = await db.one('SELECT * FROM contribution_plans WHERE tenant_id = $1 ORDER BY name LIMIT 1', [ctx.tenantId]);
    const month = new Date().toISOString().slice(0, 7);
    const paid = plan ? (await db.one(`SELECT COALESCE(SUM(amount_minor),0)::bigint s FROM ledger_transactions WHERE tenant_id = $1 AND member_id = $2 AND type = 'CONTRIBUTION' AND to_char(posted_at, 'YYYY-MM') = $3
      AND id NOT IN (SELECT reverses_id FROM ledger_transactions WHERE reverses_id IS NOT NULL)`, [ctx.tenantId, ctx.memberId, month])).s : 0;
    const txs = await db.all(`${TX_SQL} WHERE t.tenant_id = $1 AND t.member_id = $2 ORDER BY t.posted_at DESC LIMIT 20`, [ctx.tenantId, ctx.memberId]);
    return {
      tenant: tenantView(tenant), member: await memberView(m, ctx.tenantId), walletPublicKey: m.wallet_public_key,
      contribution: plan ? { planName: plan.name, amountMinor: plan.amount_minor, dueDay: plan.due_day, month, paidMinor: paid, status: paid >= plan.amount_minor ? 'PAID' : paid > 0 ? 'PARTIAL' : 'DUE' } : null,
      transactions: txs.map((t) => txRow(t, { staff: false })),
      serverTime: new Date().toISOString(),
    };
  });
  on('GET', '/member/transactions/:id', 'member', async ({ ctx, params }) => txRow(await ownTx(ctx, params.id), { staff: false }));
  on('GET', '/member/transactions/:id/verify', 'member', async ({ ctx, params }) => { const r = await ownTx(ctx, params.id); return verifyView(await verifyTransaction(db, gateway, ctx.tenantId, r.id)); });

  on('GET', '/member/wallet', 'member', async ({ ctx }) => walletStatus(db, gateway, ctx.tenantId, ctx.memberId));
  on('POST', '/member/wallet', 'member', async ({ ctx, body }) => { await registerWallet(db, ctx.tenantId, ctx.memberId, body.publicKey); return walletStatus(db, gateway, ctx.tenantId, ctx.memberId); });
  on('POST', '/member/wallet/activate', 'member', async ({ ctx }) => { requireReady(); return activateOnTestnet(db, gateway, ctx.tenantId, ctx.memberId); });
  on('POST', '/member/wallet/onramp', 'member', async ({ ctx, body }) => { requireReady(); return mockOnRamp(db, gateway, ctx.tenantId, ctx.memberId, Number(body.fiatMinor)); });

  on('GET', '/member/payments', 'member', async ({ ctx }) => Promise.all((await listIntents(db, ctx.tenantId, { memberId: ctx.memberId })).map((i) => intentView(i, { staff: false }))));
  on('POST', '/member/payments', 'member', async ({ ctx, body }) => {
    requireReady();
    return intentView(await createIntent(db, gateway, { tenantId: ctx.tenantId, memberId: ctx.memberId, purpose: body.purpose, loanId: body.loanId || null, amountMinor: Number(body.amountMinor) }), { staff: false });
  });
  on('GET', '/member/payments/:id', 'member', async ({ ctx, params }) => intentView(await ownIntent(ctx, params.id), { staff: false }));
  on('POST', '/member/payments/:id/refresh-quote', 'member', async ({ ctx, params }) => { await ownIntent(ctx, params.id); return intentView(await refreshQuote(db, ctx.tenantId, params.id), { staff: false }); });
  on('POST', '/member/payments/:id/submitted', 'member', async ({ ctx, params, body }) => { await ownIntent(ctx, params.id); return intentView(await markSubmitted(db, ctx.tenantId, params.id, body.txHash ?? null), { staff: false }); });
  on('POST', '/member/payments/:id/failed', 'member', async ({ ctx, params, body }) => { await ownIntent(ctx, params.id); return intentView(await failIntent(db, ctx.tenantId, params.id, body.reason || 'The payment could not be submitted from the wallet.'), { staff: false }); });
  on('POST', '/member/payments/:id/check', 'member', async ({ ctx, params, body }) => {
    requireReady(); await ownIntent(ctx, params.id);
    const r = await checkByTxHash(db, gateway, ctx.tenantId, params.id, body.txHash);
    return { outcomes: r.results.map((x) => x.outcome), payment: await intentView(r.intent, { staff: false }) };
  });

  // ---- cooperative admin web -----------------------------------------------------------------------------
  on('GET', '/admin/overview', 'dashboard.read', async ({ ctx }) => {
    const tenant = await db.one('SELECT * FROM tenants WHERE id = $1', [ctx.tenantId]);
    const totals = await db.one(`SELECT COALESCE(SUM(CASE WHEN account_code = '2000' THEN credit_minor - debit_minor END),0)::bigint savings,
        COALESCE(SUM(CASE WHEN account_code = '1200' THEN debit_minor - credit_minor END),0)::bigint loans FROM journal_lines WHERE tenant_id = $1`, [ctx.tenantId]);
    const members = (await db.one('SELECT COUNT(*)::int n FROM members WHERE tenant_id = $1', [ctx.tenantId])).n;
    const pay = await db.one(`SELECT COUNT(*)::int total, COUNT(*) FILTER (WHERE status = 'CONFIRMED')::int confirmed, COUNT(*) FILTER (WHERE status = ANY($2))::int exceptions FROM payment_intents WHERE tenant_id = $1`, [ctx.tenantId, EXCEPTION_STATES]);
    return {
      tenant: tenantView(tenant), network: config.stellar.network, stellarReady: gateway.ready,
      asset: { code: config.asset.code, issuer: gateway.ready ? gateway.issuerPublicKey : null },
      accounts: gateway.ready ? {
        treasury: tenant.treasury_public_key ? { publicKey: tenant.treasury_public_key, url: config.stellar.explorerAccount(tenant.treasury_public_key) } : null,
        anchor: { publicKey: gateway.keys.anchor.publicKey, url: config.stellar.explorerAccount(gateway.keys.anchor.publicKey) },
        issuer: { publicKey: gateway.issuerPublicKey, url: config.stellar.explorerAccount(gateway.issuerPublicKey) },
      } : null,
      ramp: { provider: RAMP_PROVIDER, simulated: true, rateMinorPerAsset: tenant.ramp_rate_minor_per_asset, feeMinor: tenant.ramp_fee_minor },
      totals: { members, savingsMinor: totals.savings, loansMinor: totals.loans },
      payments: pay, anchor: await anchorStats(db, ctx.tenantId),
      recent: (await db.all(`${TX_SQL} WHERE t.tenant_id = $1 ORDER BY t.posted_at DESC LIMIT 8`, [ctx.tenantId])).map((t) => txRow(t)),
    };
  });

  on('GET', '/admin/members', 'member.read', async ({ ctx }) => Promise.all((await db.all('SELECT * FROM members WHERE tenant_id = $1 ORDER BY member_no', [ctx.tenantId])).map((m) => memberView(m, ctx.tenantId))));
  on('POST', '/admin/members', 'member.create', async ({ ctx, body }) => createMember(db, ctx, body));
  on('POST', '/admin/members/:id/invitation', 'member.create', async ({ ctx, params }) => {
    const m = await db.one('SELECT * FROM members WHERE id = $1 AND tenant_id = $2', [uuid(params.id, 'Member'), ctx.tenantId]);
    if (!m) throw notFound('Member');
    const code = await createInvitation(db, ctx.tenantId, m.id, ctx.userId);
    await logActivity(db, { tenantId: ctx.tenantId, userId: ctx.userId, actor: ctx.actor, action: 'INVITATION_ISSUED', entity: 'member', entityId: m.id });
    return { memberNo: m.member_no, phone: maskPhone(m.phone), inviteCode: code, expiresInDays: config.auth.inviteDays };
  });
  on('GET', '/admin/accounts', 'transaction.read', async ({ ctx }) => accountBalances(db, ctx.tenantId));

  on('GET', '/admin/transactions', 'transaction.read', async ({ ctx }) => (await db.all(`${TX_SQL} WHERE t.tenant_id = $1 ORDER BY t.posted_at DESC LIMIT 200`, [ctx.tenantId])).map((t) => txRow(t)));
  on('GET', '/admin/transactions/:id', 'transaction.read', async ({ ctx, params }) => {
    const r = await db.one(`${TX_SQL} WHERE t.id = $1 AND t.tenant_id = $2`, [uuid(params.id, 'Transaction'), ctx.tenantId]);
    if (!r) throw notFound('Transaction');
    const full = await getTransaction(db, ctx.tenantId, r.id);
    const ev = await db.one('SELECT * FROM audit_events WHERE tx_id = $1', [r.id]);
    const batch = ev?.batch_id ? await db.one('SELECT * FROM anchor_batches WHERE id = $1', [ev.batch_id]) : null;
    const reversal = await db.one('SELECT id, receipt_no FROM ledger_transactions WHERE reverses_id = $1', [r.id]);
    const original = r.reverses_id ? await db.one('SELECT id, receipt_no FROM ledger_transactions WHERE id = $1', [r.reverses_id]) : null;
    return {
      ...txRow(r),
      lines: full.lines.map((l) => ({ n: l.line_no, account: l.account_code, accountName: CHART[l.account_code]?.name, debitMinor: l.debit_minor, creditMinor: l.credit_minor })),
      canonicalEvent: buildCanonicalEvent(full, full.lines),
      audit: ev ? { schema: ev.schema_version, eventHash: ev.event_hash, status: ev.anchor_status, leafIndex: ev.leaf_index, proof: ev.proof_json ? JSON.parse(ev.proof_json) : null } : null,
      batch: batch ? { id: batch.id, status: batch.status, merkleRoot: batch.merkle_root, leafCount: batch.leaf_count, network: batch.network, stellarTxHash: batch.stellar_tx_hash, stellarLedger: batch.stellar_ledger, anchoredAt: batch.anchored_at, attempts: batch.attempts, lastError: batch.last_error, explorerUrl: batch.stellar_tx_hash ? config.stellar.explorerTx(batch.stellar_tx_hash) : null } : null,
      reversedBy: reversal ? { id: reversal.id, receiptNo: reversal.receipt_no } : null,
      reverses: original ? { id: original.id, receiptNo: original.receipt_no } : null,
    };
  });
  on('POST', '/admin/teller/transactions', 'teller.post', async ({ ctx, body }) => {
    if (!TELLER_TYPES.includes(body.type)) throw new HttpError(400, 'BAD_TYPE', 'Choose a transaction type.');
    if (!TELLER_METHODS.includes(body.method)) throw new HttpError(400, 'BAD_METHOD', 'Choose a payment method.');
    const posted = await postTransaction(db, {
      tenantId: ctx.tenantId, type: body.type, memberId: uuid(body.memberId, 'Member'), loanId: body.loanId ? uuid(body.loanId, 'Loan') : null,
      amountMinor: Number(body.amountMinor), method: body.method, reference: body.reference ? String(body.reference).slice(0, 200) : null,
      recordedBy: ctx.actor, recordedByUser: ctx.userId, idempotencyKey: `teller:${String(body.idempotencyKey || randomUUID()).slice(0, 80)}`,
    });
    if (!posted.duplicate) await logActivity(db, { tenantId: ctx.tenantId, userId: ctx.userId, actor: ctx.actor, action: 'TELLER_TRANSACTION_POSTED', entity: 'ledger_transaction', entityId: posted.id, detail: { type: posted.type, receiptNo: posted.receipt_no } });
    return { id: posted.id, receiptNo: posted.receipt_no, duplicate: posted.duplicate };
  });
  on('POST', '/admin/transactions/:id/reverse', 'transaction.reverse', async ({ ctx, params, body }) => {
    const r = await reverseTransaction(db, ctx.tenantId, uuid(params.id, 'Transaction'), { reason: String(body.reason || '').trim().slice(0, 300), recordedBy: ctx.actor, recordedByUser: ctx.userId });
    await logActivity(db, { tenantId: ctx.tenantId, userId: ctx.userId, actor: ctx.actor, action: 'TRANSACTION_REVERSED', entity: 'ledger_transaction', entityId: params.id, detail: body.reason });
    return { id: r.id, receiptNo: r.receipt_no };
  });

  // audit anchoring & verification (Deliverable 1)
  on('GET', '/admin/transactions/:id/verify', 'transaction.read', async ({ ctx, params }) => verifyTransaction(db, gateway, ctx.tenantId, uuid(params.id, 'Transaction')));
  on('GET', '/admin/transactions/:id/proof-pack', 'audit.read', async ({ ctx, params }) => {
    const pack = await proofPack(db, ctx.tenantId, uuid(params.id, 'Transaction'));
    if (!pack) throw notFound('Transaction');
    return pack;
  });
  on('GET', '/admin/audit', 'audit.read', async ({ ctx }) => ({
    stats: await anchorStats(db, ctx.tenantId),
    batches: (await db.all('SELECT * FROM anchor_batches WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50', [ctx.tenantId])).map((b) => ({
      id: b.id, status: b.status, merkleRoot: b.merkle_root, leafCount: b.leaf_count, network: b.network, stellarTxHash: b.status === 'ANCHORED' ? b.stellar_tx_hash : null,
      stellarLedger: b.stellar_ledger, attempts: b.attempts, lastError: b.last_error, createdAt: b.created_at, anchoredAt: b.anchored_at,
      explorerUrl: b.stellar_tx_hash && b.status === 'ANCHORED' ? config.stellar.explorerTx(b.stellar_tx_hash) : null,
    })),
    queue: (await db.all(`${TX_SQL} WHERE t.tenant_id = $1 AND e.anchor_status != 'ANCHORED' ORDER BY t.posted_at`, [ctx.tenantId])).map((t) => txRow(t)),
  }));
  on('POST', '/admin/audit/anchor-now', 'audit.anchor', async ({ ctx }) => { requireReady(); return { results: await anchorOutstanding(db, gateway, ctx.tenantId) }; });
  on('POST', '/admin/audit/batches/:id/retry', 'audit.anchor', async ({ ctx, params }) => {
    requireReady();
    if (!(await db.one('SELECT 1 FROM anchor_batches WHERE id = $1 AND tenant_id = $2', [uuid(params.id, 'Batch'), ctx.tenantId]))) throw notFound('Batch');
    return submitBatch(db, gateway, params.id);
  });

  // test-asset payments (Deliverable 2)
  on('GET', '/admin/payments', 'payment.read', async ({ ctx }) => Promise.all((await listIntents(db, ctx.tenantId)).map((i) => intentView(i))));
  on('GET', '/admin/payments/:id', 'payment.read', async ({ ctx, params }) => {
    const i = await getIntent(db, ctx.tenantId, uuid(params.id, 'Payment'));
    if (!i) throw notFound('Payment');
    return {
      ...(await intentView(i)),
      events: await db.all('SELECT source_event_id, outcome, detail, tx_hash, processed_at FROM payment_events WHERE intent_id = $1 AND tenant_id = $2 ORDER BY processed_at', [i.id, ctx.tenantId]),
    };
  });
  on('POST', '/admin/payments/:id/resolve', 'payment.resolve', async ({ ctx, params, body }) =>
    intentView(await resolveException(db, ctx.tenantId, uuid(params.id, 'Payment'), { action: body.action, reason: body.reason, actor: ctx.actor, actorUser: ctx.userId })));
  on('GET', '/admin/payment-events', 'payment.read', async ({ ctx }) => ({
    events: (await db.all('SELECT * FROM payment_events WHERE tenant_id = $1 ORDER BY processed_at DESC LIMIT 100', [ctx.tenantId]))
      .map((e) => ({ ...e, amount: e.amount_stroops == null ? null : fromStroops(e.amount_stroops), asset_code: e.asset?.split(':')[0], explorer_url: config.stellar.explorerTx(e.tx_hash) })),
    deliveries: await db.all('SELECT * FROM payment_event_deliveries WHERE tenant_id = $1 ORDER BY id DESC LIMIT 300', [ctx.tenantId]),
  }));
  on('GET', '/admin/ramp-orders', 'payment.read', async ({ ctx }) => (await db.all('SELECT * FROM ramp_orders WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50', [ctx.tenantId]))
    .map((o) => ({ ...o, asset_amount: fromStroops(o.asset_stroops), explorer_url: o.stellar_tx_hash ? config.stellar.explorerTx(o.stellar_tx_hash) : null })));
  on('GET', '/admin/audit-log', 'auditlog.read', async ({ ctx }) => db.all('SELECT id, at, actor, action, entity, entity_id, detail FROM activity_log WHERE tenant_id = $1 ORDER BY id DESC LIMIT 200', [ctx.tenantId]));
  on('GET', '/admin/roles', 'dashboard.read', async () => Object.entries(ROLES).map(([k, r]) => ({ role: k, label: r.label, permissions: r.perms })));

  // ---- plumbing -----------------------------------------------------------------------------------------------
  const readBody = (req) => new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 1e6) reject(new HttpError(413, 'TOO_LARGE', 'Request too large.')); });
    req.on('end', () => { try { const v = raw ? JSON.parse(raw) : {}; resolve(v && typeof v === 'object' ? v : {}); } catch { reject(new HttpError(400, 'BAD_JSON', 'Invalid JSON body.')); } });
    req.on('error', reject);
  });

  function serveStatic(urlPath, res) {
    const rel = urlPath === '/' ? 'index.html' : urlPath.slice(1);
    const file = path.normalize(path.join(publicDir, rel));
    if (!file.startsWith(publicDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return false;
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
    fs.createReadStream(file).pipe(res);
    return true;
  }

  async function authorize(route, req) {
    if (route.access === 'public') return null;
    const header = req.headers.authorization || '';
    const ctx = await authenticate(db, header.startsWith('Bearer ') ? header.slice(7).trim() : null);
    if (!ctx) throw new HttpError(401, 'UNAUTHENTICATED', 'Please sign in again.');
    if (route.access === 'session') return ctx;
    if (route.access === 'member') {
      if (ctx.role !== 'MEMBER' || !ctx.memberId) throw new HttpError(403, 'FORBIDDEN', 'This is only available in the member app.');
      return ctx;
    }
    if (!can(ctx.role, route.access)) throw new HttpError(403, 'FORBIDDEN', `Your role (${ctx.roleLabel}) is not allowed to do this.`);
    return ctx;
  }

  async function handler(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const send = (status, payload) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(payload)); };
    try {
      if (url.pathname === '/healthz') return send(200, { ok: true });
      if (!url.pathname.startsWith('/api/')) {
        if (req.method === 'GET' && serveStatic(decodeURIComponent(url.pathname), res)) return;
        return send(404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
      }
      for (const r of routes) {
        const m = r.method === req.method && r.re.exec(url.pathname);
        if (!m) continue;
        const ctx = await authorize(r, req);
        const body = req.method === 'POST' ? await readBody(req) : {};
        return send(200, await r.handler({ ctx, params: m.groups || {}, query: url.searchParams, body, ip: req.socket.remoteAddress || 'unknown' }));
      }
      send(404, { error: { code: 'NOT_FOUND', message: 'Unknown API route.' } });
    } catch (err) {
      const known = err instanceof HttpError || err instanceof LedgerError || err instanceof PaymentError || err instanceof AuthError;
      if (!known) console.error('[api]', err);
      send(err.status || (known ? 400 : 500), { error: { code: known ? (err.code || 'ERROR') : 'INTERNAL', message: known ? err.message : 'Something went wrong on our side. Please try again.' } });
    }
  }

  return { handler };
}
