// npm run e2e:testnet
// End-to-end run against LIVE Stellar testnet through the running API (start it first: npm start).
//
// The script plays three real actors over the same HTTP API the products use:
//   * staff (teller, treasurer, another cooperative's admin) with their own logins
//   * a member, exactly as the mobile app does it: accepts an invitation, sets a PIN, creates a wallet key
//     LOCALLY using the phone's own wallet code (mobile/src/lib/stellar.ts), signs and submits payments
//   * an auditor/attacker with direct database access, to prove tamper detection
// It writes docs/EVIDENCE.md with real testnet transaction references.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { config } from '../src/config.js';
import { hashEvent } from '../src/audit/canonical.js';
import { rootFromProof } from '../src/audit/merkle.js';
import { createKeypair, addTrustline, sendPayment, loadAccountState } from '../mobile/src/lib/stellar.ts';

const BASE = `${process.env.KT_BASE_URL || `http://localhost:${config.port}`}/api/v1`;
const COOP = process.env.KT_E2E_COOP || 'Umoja Savings SACCO';      // Kenya chapter cooperative
const OTHER = 'Unity Savings Cooperative';
const MEMBER_INDEX = 2;                                              // third seeded member; the first two are left for phone testing
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const steps = [];
let failed = 0;

async function api(p, { token, body, method } = {}) {
  const res = await fetch(BASE + p, { method: method || (body === undefined ? 'GET' : 'POST'), headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${res.status}`), { code: data?.error?.code, status: res.status });
  return data;
}
const expectError = async (fn) => { try { await fn(); return null; } catch (e) { return e.code || `HTTP_${e.status}`; } };

function record(section, name, ok, evidence = '') {
  steps.push({ section, name, ok, evidence });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${section}] ${name}${evidence ? `\n        ${evidence.replace(/\n/g, '\n        ')}` : ''}`);
}
async function until(fn, { tries = 40, delay = 2500 } = {}) {
  for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await sleep(delay); }
  return null;
}
const link = (hash) => `[\`${hash}\`](${config.stellar.explorerTx(hash)})`;

// ---- sign-in details generated at first start (data/initial-credentials.txt) ------------------------------
if (!fs.existsSync(config.credentialsPath)) throw new Error(`Missing ${config.credentialsPath}. Start the server once (npm start) so it can seed the database.`);
const credLines = fs.readFileSync(config.credentialsPath, 'utf8').split('\n').map((l) => l.split('|').map((x) => x.trim()));
const staffLogin = async (coop, role) => {
  const row = credLines.find((l) => l[0] === coop && l[1] === role);
  return (await api('/auth/staff/login', { body: { email: row[2], password: row[3].replace('password: ', ''), device: 'e2e' } })).token;
};
const sql = new pg.Client({ connectionString: config.databaseUrl });
await sql.connect();

const teller = await staffLogin(COOP, 'TELLER'), treasurer = await staffLogin(COOP, 'TREASURER'), admin = await staffLogin(COOP, 'COOP_ADMIN'), outsider = await staffLogin(OTHER, 'COOP_ADMIN');
const overview = await api('/admin/overview', { token: treasurer });
if (!overview.stellarReady || overview.network !== 'TESTNET') throw new Error('Server is not connected to Stellar TESTNET.');
const sym = overview.tenant.symbol;
const fmt = (minor) => `${sym} ${(minor / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 })}`;
const members = await api('/admin/members', { token: admin });
const target = members[MEMBER_INDEX];
console.log(`KoopTrust e2e against ${BASE} · ${overview.tenant.name} (${overview.tenant.currency}) · Stellar ${overview.network}\n`);

// =============================== Access control ===============================
const AC = 'AC';
record(AC, 'API refuses unauthenticated requests', (await expectError(() => api('/admin/transactions'))) === 'UNAUTHENTICATED' && (await expectError(() => api('/member/home'))) === 'UNAUTHENTICATED');
record(AC, 'Role check: a Teller cannot trigger anchoring or read the payments log', (await expectError(() => api('/admin/audit/anchor-now', { token: teller, body: {} }))) === 'FORBIDDEN' && (await expectError(() => api('/admin/payments', { token: teller }))) === 'FORBIDDEN');

// =============================== Deliverable 1 ===============================
const D1 = 'D1';
const key = `e2e-${Date.now()}`;
const dep = await api('/admin/teller/transactions', { token: teller, body: { memberId: target.id, type: 'DEPOSIT', amountMinor: 250_000, method: 'MOBILE_MONEY', idempotencyKey: key } });
record(D1, `Teller posts a ${overview.tenant.mobileMoneyLabel} deposit to the cooperative ledger`, !!dep.receiptNo, `receipt ${dep.receiptNo} · ${fmt(250_000)}`);
const dup = await api('/admin/teller/transactions', { token: teller, body: { memberId: target.id, type: 'DEPOSIT', amountMinor: 250_000, method: 'MOBILE_MONEY', idempotencyKey: key } });
record(D1, 'Duplicate teller submission (same idempotency key) creates no second entry', dup.id === dep.id && dup.duplicate === true, `second call returned the same receipt ${dup.receiptNo}`);
record(AC, "Tenant isolation: another cooperative's admin cannot open this cooperative's record", (await expectError(() => api(`/admin/transactions/${dep.id}`, { token: outsider }))) === 'NOT_FOUND');

await api('/admin/audit/anchor-now', { token: treasurer, body: {} });
const anchored = await until(async () => { const t = await api(`/admin/transactions/${dep.id}`, { token: treasurer }); return t.anchorStatus === 'ANCHORED' ? t : null; }, { tries: 20 });
record(D1, 'Record hash is anchored on Stellar testnet and the transaction reference is stored', !!anchored?.batch?.stellarTxHash,
  anchored ? `anchor tx ${link(anchored.batch.stellarTxHash)} · ledger ${anchored.batch.stellarLedger}\nmerkle root \`${anchored.batch.merkleRoot}\` (${anchored.batch.leafCount} record${anchored.batch.leafCount > 1 ? 's' : ''} in batch)\nrecord hash \`${anchored.audit.eventHash}\`` : 'not anchored in time');

let v = await api(`/admin/transactions/${dep.id}/verify`, { token: treasurer });
record(D1, 'Verification of the untouched record passes (source, proof, chain)', v.status === 'VERIFIED', v.checks.map((c) => `${c.id}=${c.ok}`).join(' '));

if (anchored) {
  // Independent verification: only SHA-256 and a direct read from Horizon decide the result here.
  const root = rootFromProof(hashEvent(anchored.canonicalEvent), anchored.audit.proof);
  const onChain = await (await fetch(`${config.stellar.horizonUrl}/transactions/${anchored.batch.stellarTxHash}`)).json();
  const memoHex = Buffer.from(onChain.memo || '', 'base64').toString('hex');
  record(D1, 'Independent check: root recomputed from the record equals the memo read directly from Horizon', onChain.successful && onChain.memo_type === 'hash' && memoHex === root, `horizon memo \`${memoHex}\`\nrecomputed  \`${root}\``);
  const ops = await (await fetch(`${config.stellar.horizonUrl}/transactions/${anchored.batch.stellarTxHash}/operations`)).json();
  const chainText = JSON.stringify([onChain, ops]);
  const pii = [target.fullName, ...target.fullName.split(' '), target.phone, target.phone.slice(-6), target.memberNo, target.id];
  record(D1, 'Privacy: the on-chain transaction contains no member name, phone, member number or id', !pii.some((x) => chainText.includes(x)), 'on-chain data is a 32-byte hash memo and one data entry holding the same hash');
}

// Tamper: edit the posted record directly in PostgreSQL, bypassing the application.
await sql.query('UPDATE ledger_transactions SET amount_minor = amount_minor + 5000000 WHERE id = $1', [dep.id]);
v = await api(`/admin/transactions/${dep.id}/verify`, { token: treasurer });
const src = v.checks.find((c) => c.id === 'SOURCE');
record(D1, 'TAMPER: after the amount is edited directly in the database, verification FAILS', v.status === 'MISMATCH' && src.ok === false && v.checks.find((c) => c.id === 'CHAIN')?.ok === false, `SQL: UPDATE ledger_transactions SET amount_minor = amount_minor + 5000000\ncommitted \`${src.expected}\`\nnow       \`${src.actual}\``);
const pubBad = await api(`/public/verify/${dep.receiptNo}`);
record(D1, 'Public verify page (no login) reports Mismatch and exposes no member data', pubBad.status === 'MISMATCH' && !JSON.stringify(pubBad).includes(target.fullName.split(' ')[0]));
await sql.query('UPDATE ledger_transactions SET amount_minor = amount_minor - 5000000 WHERE id = $1', [dep.id]);
v = await api(`/admin/transactions/${dep.id}/verify`, { token: treasurer });
record(D1, 'After the original value is restored, verification passes again', v.status === 'VERIFIED');

// =============================== Deliverable 2 ===============================
const D2 = 'D2';
// Member onboarding exactly as in the mobile app.
const invitation = await api(`/admin/members/${target.id}/invitation`, { token: admin, body: {} });
const pin = String(Math.floor(Math.random() * 900000) + 100000).replace(/^(\d)\1{5}$/, '482915').replace(/^(123456|234567|345678|456789|654321|765432|876543|987654)$/, '482915');
const session = await api('/auth/member/accept-invitation', { body: { phone: target.phone, code: invitation.inviteCode, pin, device: 'e2e-phone' } });
const member = session.token;
const home0 = await api('/member/home', { token: member });
record(D2, 'Member joins with a one-time invitation code and sets a PIN (mobile app sign-up flow)', home0.member.memberNo === target.memberNo && home0.member.status === 'ACTIVE', `${target.memberNo} signed in; invitation reuse -> ${await expectError(() => api('/auth/member/accept-invitation', { body: { phone: target.phone, code: invitation.inviteCode, pin } }))}`);

// Non-custodial wallet: the key is created here ("on the phone"); only the public key goes to the server.
const wallet = createKeypair();
let w = await api('/member/wallet', { token: member, body: { publicKey: wallet.publicKey } });
const net = { horizonUrl: w.horizonUrl, networkPassphrase: w.networkPassphrase };
const asset = w.asset;
await api('/member/wallet/activate', { token: member, body: {} });
const trust = await addTrustline(net, wallet.secret, asset);
const ramp = await api('/member/wallet/onramp', { token: member, body: { fiatMinor: 5_000_000 } });
w = await api('/member/wallet', { token: member });
const stored = await sql.query('SELECT * FROM members WHERE id = $1', [target.id]);
record(D2, 'Wallet created on the device; server holds only the public key; trustline signed on the device', w.trustsAsset && w.publicKey === wallet.publicKey && !JSON.stringify(stored.rows).includes(wallet.secret),
  `wallet \`${wallet.publicKey}\`\ntrustline tx ${link(trust.hash)} (signed by the member's key)`);
record(D2, 'MOCK on-ramp: local-currency leg simulated, test asset issued on testnet to the member wallet', ramp.simulated === true && Number(w.balances[asset.code]) > 0, `${fmt(5_000_000)} (simulated ${overview.tenant.mobileMoneyLabel}) -> ${ramp.assetAmount} ${asset.code} in ${link(ramp.hash)}`);

const savings = async () => (await api('/member/home', { token: member })).member.savingsMinor;
const newPayment = (purpose, amountMinor, loanId) => api('/member/payments', { token: member, body: { purpose, amountMinor, loanId } });
const payFromPhone = (p, over = {}) => sendPayment(net, wallet.secret, { destination: p.destination, asset: { code: p.assetCode, issuer: p.assetIssuer }, amount: p.assetAmount, memo: p.memo, ...over });
const waitPayment = (id, wanted) => until(async () => { const i = await api(`/member/payments/${id}`, { token: member }); return wanted.includes(i.status) ? i : null; });
const scale = (amount, k) => (Math.floor(Number(amount) * k * 1e7) / 1e7).toFixed(7);

const plan = home0.contribution.amountMinor;
const before = await savings();
let c = await newPayment('CONTRIBUTION', plan);
record(D2, 'Payment instructions issued for a contribution (asset, exact amount, destination, reference, fee, rate, expiry)', c.status === 'AWAITING_PAYMENT' && c.network === 'TESTNET',
  `pay ${fmt(plan)} -> send ${c.assetAmount} ${c.assetCode} to \`${c.destination}\` memo \`${c.memo}\`\nrate 1 ${c.assetCode} = ${fmt(c.rateMinorPerAsset)}, fee ${fmt(c.feeMinor)} (simulated provider), quote ${c.quoteId} expires ${c.quoteExpiresAt}`);
let sent = await payFromPhone(c);
c = await api(`/member/payments/${c.id}/submitted`, { token: member, body: { txHash: sent.hash } });
record(D2, 'Status tracking: payment signed on the device and submitted -> "Confirming"', c.status === 'PENDING_CONFIRMATION', `payment tx ${link(sent.hash)}`);
c = await waitPayment(c.id, ['CONFIRMED']);
record(D2, 'Testnet confirmation is mapped to the correct ledger entry', !!c?.ledger && c.ledger.settlementTxHash === sent.hash && c.ledger.amountMinor === plan && (await savings()) === before + plan,
  c ? `ledger entry ${c.ledger.receiptNo} (${c.ledger.typeLabel}, ${fmt(c.ledger.amountMinor)}) <- payment tx ${link(sent.hash)}\nmember savings ${fmt(before)} -> ${fmt(before + plan)}` : 'not confirmed in time');

if (c) {
  // Duplicate deliveries: a manual re-check, then the watcher replaying the whole account history.
  const recheck = await api(`/member/payments/${c.id}/check`, { token: member, body: { txHash: sent.hash } });
  await sql.query('UPDATE tenants SET payments_cursor = NULL WHERE id = $1', [overview.tenant.id]);
  const deliveries = await until(async () => {
    const ev = await api('/admin/payment-events', { token: treasurer });
    const mine = ev.events.find((e) => e.tx_hash === sent.hash);
    const d = ev.deliveries.filter((x) => x.source_event_id === mine?.source_event_id);
    return d.filter((x) => x.result === 'DUPLICATE_IGNORED').length >= 2 ? { mine, d } : null;
  }, { tries: 16 });
  record(D2, 'DUPLICATE EVENT: the same confirmation delivered again is ignored; the balance does not change',
    recheck.outcomes[0] === 'DUPLICATE_IGNORED' && !!deliveries && (await savings()) === before + plan,
    deliveries ? `operation ${deliveries.mine.source_event_id}: ${deliveries.d.length} deliveries (${deliveries.d.map((x) => `${x.channel}:${x.result}`).join(', ')}), credited once` : 'duplicate deliveries not observed');

  await api('/admin/audit/anchor-now', { token: treasurer, body: {} });
  const sealed = await until(async () => { const r = await api(`/member/transactions/${c.ledger.id}/verify`, { token: member }); return r.status === 'VERIFIED' ? r : null; }, { tries: 20 });
  record(D2, "The payment's ledger entry is itself anchored, and the member can verify it from the app", !!sealed, sealed ? `anchor tx ${link(sealed.anchor.stellarTxHash)}` : '');
}

const loan0 = (await api('/member/home', { token: member })).member.loans[0];
let lr = await newPayment('LOAN_REPAYMENT', loan0.instalmentMinor, loan0.id);
sent = await payFromPhone(lr);
await api(`/member/payments/${lr.id}/submitted`, { token: member, body: { txHash: sent.hash } });
lr = await waitPayment(lr.id, ['CONFIRMED']);
const loan1 = (await api('/member/home', { token: member })).member.loans[0];
record(D2, 'Loan repayment with the test asset reduces the loan balance by exactly the amount paid', !!lr && loan1.balanceMinor === loan0.balanceMinor - loan0.instalmentMinor,
  lr ? `ledger entry ${lr.ledger.receiptNo} <- payment tx ${link(sent.hash)}\nloan balance ${fmt(loan0.balanceMinor)} -> ${fmt(loan1.balanceMinor)}` : 'not confirmed in time');

const balBeforeFailures = await savings();
let u = await newPayment('CONTRIBUTION', plan);
sent = await payFromPhone(u, { amount: scale(u.assetAmount, 0.6) });
u = await waitPayment(u.id, ['UNDERPAID']);
record(D2, 'FAILURE STATE: underpayment is parked as an exception and NOT credited', !!u && !u.ledger && (await savings()) === balBeforeFailures, `payment tx ${link(sent.hash)} · received ${u?.receivedAmount} of ${u?.assetAmount}`);
const noReason = await expectError(() => api(`/admin/payments/${u.id}/resolve`, { token: treasurer, body: { action: 'CREDIT_RECEIVED', reason: '' } }));
const tellerTry = await expectError(() => api(`/admin/payments/${u.id}/resolve`, { token: teller, body: { action: 'CREDIT_RECEIVED', reason: 'x' } }));
const resolved = await api(`/admin/payments/${u.id}/resolve`, { token: treasurer, body: { action: 'CREDIT_RECEIVED', reason: 'e2e: member agreed to a part payment' } });
record(D2, 'Exception resolution needs the right role and a reason, then credits only the value actually received', noReason === 'REASON_REQUIRED' && tellerTry === 'FORBIDDEN' && resolved.status === 'CONFIRMED' && resolved.ledger.amountMinor < plan, `Treasurer credited ${fmt(resolved.ledger.amountMinor)} via ${resolved.ledger.receiptNo}`);

const balMid = await savings();
let wa = await newPayment('CONTRIBUTION', plan);
sent = await payFromPhone(wa, { asset: 'native', amount: '5.0000000' });
wa = await waitPayment(wa.id, ['WRONG_ASSET']);
record(D2, 'FAILURE STATE: wrong asset (testnet XLM) is rejected and not credited', !!wa && !wa.ledger, `payment tx ${link(sent.hash)}`);

let late = await newPayment('CONTRIBUTION', plan);
await sql.query("UPDATE payment_intents SET quote_expires_at = now() - interval '5 seconds' WHERE id = $1", [late.id]);   // operator shortens the quote window
const expired = await waitPayment(late.id, ['EXPIRED']);
sent = await payFromPhone(late);
late = await waitPayment(late.id, ['LATE']);
record(D2, 'FAILURE STATE: quote expires unpaid (EXPIRED); a payment sent afterwards is flagged LATE and not credited', !!expired && !!late && !late.ledger, `payment tx ${link(sent.hash)}`);

const stray = await sendPayment(net, wallet.secret, { destination: c.destination, asset, amount: '1.0000000', memo: null });
const unmatched = await until(async () => (await api('/admin/payment-events', { token: treasurer })).events.find((e) => e.tx_hash === stray.hash && e.outcome === 'UNMATCHED'), { tries: 16 });
record(D2, 'FAILURE STATE: a payment without a reference is recorded as UNMATCHED and credited to nobody', !!unmatched, `payment tx ${link(stray.hash)}`);

const bad = await newPayment('CONTRIBUTION', plan);
const e1 = await expectError(() => api(`/member/payments/${bad.id}/check`, { token: member, body: { txHash: 'not-a-hash' } }));
const e2 = await expectError(() => api(`/member/payments/${bad.id}/check`, { token: member, body: { txHash: 'ab'.repeat(32) } }));
const e3 = await expectError(() => api(`/member/payments/${bad.id}/check`, { token: member, body: { txHash: trust.hash } }));
record(D2, 'INVALID REFERENCES: malformed, unknown and unrelated transaction hashes are rejected', e1 === 'INVALID_REFERENCE' && e2 === 'REFERENCE_NOT_FOUND' && e3 === 'REFERENCE_MISMATCH', `${e1}, ${e2}, ${e3}`);
const failedIntent = await api(`/member/payments/${bad.id}/failed`, { token: member, body: { reason: 'op_underfunded' } });
record(D2, 'FAILURE STATE: a submission rejected by the network is recorded as FAILED and can be re-quoted', failedIntent.status === 'FAILED' && (await api(`/member/payments/${bad.id}/refresh-quote`, { token: member, body: {} })).status === 'AWAITING_PAYMENT');
record(D2, 'None of the failure cases changed the member balance', (await savings()) === balMid);

const orders = await api('/admin/ramp-orders', { token: treasurer });
record(D2, 'On-ramp and off-ramp steps are recorded and clearly labelled as simulated', orders.some((o) => o.kind === 'ONRAMP') && orders.some((o) => o.kind === 'OFFRAMP') && orders.every((o) => o.simulated === true && /simulated/i.test(o.provider)), `${orders.length} orders, provider "${orders[0]?.provider}"`);
const finalWallet = await loadAccountState(net, wallet.publicKey, asset);
record(D2, 'All test payments are on the Stellar TEST network with the test asset', w.network === 'TESTNET' && /testnet/.test(w.horizonUrl), `member wallet now holds ${finalWallet.balances[asset.code]} ${asset.code} (test asset, no value)`);

// =============================== Evidence file ===============================
const final = await api('/admin/overview', { token: treasurer });
await sql.end();
const sections = [['AC', 'Access control and tenant isolation'], ['D1', 'Deliverable 1 - cryptographic anchoring and verification'], ['D2', 'Deliverable 2 - test-asset payment flow and reconciliation']];
const md = `# KoopTrust - testnet evidence

> **STELLAR TESTNET.** Every transaction below is on the Stellar **test** network. \`${final.asset.code}\` is a test asset
> with no value. No real money moved. The on/off-ramp provider is a labelled simulation.

Generated by \`npm run e2e:testnet\` on ${new Date().toISOString()} against live Stellar testnet (\`${config.stellar.horizonUrl}\`),
through the running API, for **${final.tenant.name}** (${final.tenant.country}, ${final.tenant.currency}).
The member steps use the mobile app's own wallet code (\`mobile/src/lib/stellar.ts\`): keys are created and
transactions signed outside the server.

**Result: ${steps.length - failed} of ${steps.length} checks passed.**

## Stellar testnet accounts (public keys)

| Role | Account |
|---|---|
| Cooperative treasury (receives payments) | [\`${final.accounts.treasury.publicKey}\`](${final.accounts.treasury.url}) |
| Anchor account (seals records) | [\`${final.accounts.anchor.publicKey}\`](${final.accounts.anchor.url}) |
| ${final.asset.code} test asset issuer | [\`${final.accounts.issuer.publicKey}\`](${final.accounts.issuer.url}) |
| Member wallet used in this run (key generated by the script, as on a phone) | [\`${wallet.publicKey}\`](${config.stellar.explorerAccount(wallet.publicKey)}) |

${sections.map(([k, title]) => `## ${title}

| # | Check | Result | Evidence |
|---|---|---|---|
${steps.filter((s) => s.section === k).map((s, i) => `| ${i + 1} | ${s.name} | ${s.ok ? 'PASS' : '**FAIL**'} | ${s.evidence.replace(/\n/g, '<br>').replace(/\|/g, '\\|')} |`).join('\n')}`).join('\n\n')}

## State of the audit register after the run

- Posted ledger transactions: ${final.anchor.transactions}
- Audit events: ${final.anchor.events} (register ${final.anchor.reconciled ? 'matches' : 'DOES NOT MATCH'})
- Anchored: ${final.anchor.anchored} · pending: ${final.anchor.pending} · failed: ${final.anchor.failed}
- Crypto payments: ${final.payments.total} total, ${final.payments.confirmed} confirmed, ${final.payments.exceptions} waiting for a staff decision

## How to reproduce

1. \`npm install\`, \`npm run db:start\`, \`npm start\`
2. In a second terminal: \`npm run e2e:testnet\`
3. Open any explorer link above to see the transaction on Stellar testnet.
`;
const out = path.join(config.root, 'docs', 'EVIDENCE.md');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, md);
console.log(`\n${steps.length - failed} of ${steps.length} checks passed. Evidence written to ${out}`);
process.exit(failed ? 1 : 0);
