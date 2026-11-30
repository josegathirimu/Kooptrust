// Deliverable 2 - test-asset payment flow, payment-to-ledger mapping, duplicate protection, failure states.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, NG, KE, MUSA, WANJIRU, LOAN, TREASURY, newContribution, pay, count } from './helpers.js';
import { memberBalance, loanBalance, getTransaction } from '../src/ledger/ledger.js';
import { createIntent, getIntent, expireStale, refreshQuote, setStatus, markSubmitted, failIntent } from '../src/payments/intents.js';
import { pollOnce, checkByTxHash } from '../src/payments/watcher.js';
import { processPaymentEvent, resolveException } from '../src/payments/processor.js';
import { registerWallet, walletStatus, activateOnTestnet, mockOnRamp } from '../src/payments/wallet.js';
import { quote, fiatValue } from '../src/payments/ramp-mock.js';
import { anchorOutstanding } from '../src/audit/anchor-service.js';
import { verifyTransaction } from '../src/audit/verify.js';
import { fakeKey } from '../src/stellar/fake-gateway.js';

const intent = (db, id) => getIntent(db, NG, id);
const past = () => new Date(Date.now() - 1000).toISOString();

test('quote: asset amount covers amount + fee at the cooperative rate, rounded up to 7 decimals', () => {
  const q = quote(1_000_000, { rate: 155_000, feeMinor: 5_000 });
  assert.equal(q.assetStroops, 64_838_710);
  assert.ok(fiatValue(q.assetStroops, 155_000) >= 1_005_000);
  assert.equal(q.simulated, true);
});

test('payment instructions: testnet destination, approved asset + issuer, unique reference, expiry', async (t) => {
  const { db, gw } = await setup(t);
  const a = await newContribution(db, gw); const b = await newContribution(db, gw);
  assert.equal(a.status, 'AWAITING_PAYMENT');
  assert.equal(a.destination, TREASURY[NG]);
  assert.equal(a.asset_issuer, gw.issuerPublicKey);
  assert.equal(a.network, 'TESTNET');
  assert.match(a.memo, /^KT-[A-Z2-9]{10}$/);
  assert.notEqual(a.memo, b.memo);
  assert.ok(Buffer.byteLength(a.memo) <= 28, 'fits in a Stellar text memo');
  assert.ok(new Date(a.quote_expires_at) > new Date());
});

test('per-cooperative configuration: Kenyan and Nigerian cooperatives quote in their own currency, rate and treasury', async (t) => {
  const { db, gw } = await setup(t);
  const ng = await newContribution(db, gw, 1_000_000);
  const ke = await createIntent(db, gw, { tenantId: KE, memberId: WANJIRU, purpose: 'CONTRIBUTION', amountMinor: 200_000 });
  assert.deepEqual([ng.currency, ke.currency], ['NGN', 'KES']);
  assert.deepEqual([ng.rate_minor_per_asset, ke.rate_minor_per_asset], [155_000, 12_900]);
  assert.deepEqual([ng.destination, ke.destination], [TREASURY[NG], TREASURY[KE]]);
});

test('HAPPY PATH: confirmed contribution is mapped to exactly one ledger entry with the tx reference', async (t) => {
  const { db, gw } = await setup(t);
  const before = await memberBalance(db, NG, MUSA);
  const i = await newContribution(db, gw);
  const sent = await pay(gw, i);
  assert.equal((await markSubmitted(db, NG, i.id, sent.hash)).status, 'PENDING_CONFIRMATION');

  const { processed } = await pollOnce(db, gw);
  assert.equal(processed[0].outcome, 'CONFIRMED');
  const done = await intent(db, i.id);
  assert.equal(done.status, 'CONFIRMED');
  const entry = await getTransaction(db, NG, done.ledger_tx_id);
  assert.equal(entry.type, 'CONTRIBUTION');
  assert.equal(entry.method, 'STELLAR_TESTNET');
  assert.equal(entry.amount_minor, 1_000_000);
  assert.equal(entry.payment_intent_id, i.id);
  assert.equal(entry.settlement_tx_hash, sent.hash);
  assert.equal(entry.settlement_network, 'TESTNET');
  assert.equal(await memberBalance(db, NG, MUSA), before + 1_000_000);
  assert.equal(await count(db, 'ramp_orders', "kind = 'OFFRAMP' AND simulated AND intent_id = $1", [i.id]), 1);
});

test('HAPPY PATH: loan repayment reduces the loan balance and the entry can be anchored and verified', async (t) => {
  const { db, gw } = await setup(t);
  const before = await loanBalance(db, NG, LOAN);
  const i = await createIntent(db, gw, { tenantId: NG, memberId: MUSA, purpose: 'LOAN_REPAYMENT', loanId: LOAN, amountMinor: 1_275_000 });
  await pay(gw, i);
  await pollOnce(db, gw);
  const done = await intent(db, i.id);
  assert.equal(done.status, 'CONFIRMED');
  assert.equal(await loanBalance(db, NG, LOAN), before - 1_275_000);
  await anchorOutstanding(db, gw);
  assert.equal((await verifyTransaction(db, gw, NG, done.ledger_tx_id)).status, 'VERIFIED');
});

test('DUPLICATE EVENT: the same confirmation delivered again (in any way) never double-credits', async (t) => {
  const { db, gw, tenant } = await setup(t);
  const before = await memberBalance(db, NG, MUSA);
  const i = await newContribution(db, gw);
  const sent = await pay(gw, i);
  await pollOnce(db, gw);

  assert.equal((await checkByTxHash(db, gw, NG, i.id, sent.hash)).results[0].outcome, 'DUPLICATE_IGNORED');   // manual re-check
  await db.run('UPDATE tenants SET payments_cursor = NULL');                                                   // watcher restarts from scratch
  assert.equal((await pollOnce(db, gw)).processed[0].outcome, 'DUPLICATE_IGNORED');
  const p = gw.payments.at(-1);                                                                                // webhook-style redelivery, 5 at once
  const evt = { sourceEventId: p.id, txHash: p.txHash, memo: i.memo, to: p.to, from: p.from, assetCode: p.assetCode, assetIssuer: p.assetIssuer, amountStroops: p.amountStroops, successful: true, createdAt: p.createdAt };
  const again = await Promise.all(Array.from({ length: 5 }, async () => processPaymentEvent(db, await tenant(NG), evt, { channel: 'redelivery' })));
  assert.ok(again.every((r) => r.outcome === 'DUPLICATE_IGNORED'));

  assert.equal(await memberBalance(db, NG, MUSA), before + 1_000_000, 'credited once only');
  assert.equal(await count(db, 'ledger_transactions', 'payment_intent_id = $1', [i.id]), 1);
  assert.equal(await count(db, 'payment_event_deliveries', "result = 'DUPLICATE_IGNORED'"), 7);
});

test('DUPLICATE EVENT under a race: the first delivery arriving 5 times at once posts exactly one ledger entry', async (t) => {
  const { db, gw, tenant } = await setup(t);
  const before = await memberBalance(db, NG, MUSA);
  const i = await newContribution(db, gw);
  await pay(gw, i);
  const p = gw.payments.at(-1);
  const evt = { sourceEventId: p.id, txHash: p.txHash, memo: i.memo, to: p.to, from: p.from, assetCode: p.assetCode, assetIssuer: p.assetIssuer, amountStroops: p.amountStroops, successful: true, createdAt: p.createdAt };
  const ten = await tenant(NG);
  const results = await Promise.all(Array.from({ length: 5 }, () => processPaymentEvent(db, ten, evt)));
  assert.equal(results.filter((r) => r.outcome === 'CONFIRMED').length, 1);
  assert.equal(results.filter((r) => r.outcome === 'DUPLICATE_IGNORED').length, 4);
  assert.equal(await memberBalance(db, NG, MUSA), before + 1_000_000);
});

test('DUPLICATE PAYMENT: a second on-chain payment with the same reference is flagged, not credited', async (t) => {
  const { db, gw } = await setup(t);
  const before = await memberBalance(db, NG, MUSA);
  const i = await newContribution(db, gw);
  await pay(gw, i); await pay(gw, i);
  const { processed } = await pollOnce(db, gw);
  assert.deepEqual(processed.map((p) => p.outcome), ['CONFIRMED', 'DUPLICATE_PAYMENT']);
  assert.equal(await memberBalance(db, NG, MUSA), before + 1_000_000);
});

test('UNDERPAID / OVERPAID: parked as exceptions, nothing credited until staff resolve with a reason', async (t) => {
  const { db, gw } = await setup(t);
  const before = await memberBalance(db, NG, MUSA);
  const under = await newContribution(db, gw); const over = await newContribution(db, gw);
  await pay(gw, under, { amountStroops: Math.floor(under.asset_amount_stroops * 0.6) });
  await pay(gw, over, { amountStroops: Math.ceil(over.asset_amount_stroops * 1.25) });
  await pollOnce(db, gw);
  assert.equal((await intent(db, under.id)).status, 'UNDERPAID');
  assert.equal((await intent(db, over.id)).status, 'OVERPAID');
  assert.equal(await memberBalance(db, NG, MUSA), before, 'no silent credit');

  await assert.rejects(resolveException(db, NG, under.id, { action: 'CREDIT_RECEIVED', reason: '' }), { code: 'REASON_REQUIRED' });
  const fixed = await resolveException(db, NG, under.id, { action: 'CREDIT_RECEIVED', reason: 'Member agreed to a part payment', actor: 'Treasurer' });
  assert.equal(fixed.status, 'CONFIRMED');
  const credited = (await getTransaction(db, NG, fixed.ledger_tx_id)).amount_minor;
  assert.ok(credited > 0 && credited < 1_000_000);
  assert.equal(await memberBalance(db, NG, MUSA), before + credited);
  await assert.rejects(resolveException(db, NG, under.id, { action: 'CREDIT_RECEIVED', reason: 'again' }), { code: 'BAD_STATE' });

  assert.equal((await resolveException(db, NG, over.id, { action: 'REFUND', reason: 'Refund the whole payment' })).status, 'REFUND_DUE');
  assert.equal(await memberBalance(db, NG, MUSA), before + credited);
});

test('WRONG ASSET and MISSING REFERENCE are never credited', async (t) => {
  const { db, gw } = await setup(t);
  const before = await memberBalance(db, NG, MUSA);
  const a = await newContribution(db, gw); const b = await newContribution(db, gw);
  await pay(gw, a, { assetCode: 'XLM', amountStroops: 5e7 });
  await pay(gw, b, { memoText: null });
  const { processed } = await pollOnce(db, gw);
  assert.deepEqual(processed.map((p) => p.outcome), ['WRONG_ASSET', 'UNMATCHED']);
  assert.equal((await intent(db, a.id)).status, 'WRONG_ASSET');
  assert.equal((await intent(db, b.id)).status, 'AWAITING_PAYMENT');
  assert.equal(await memberBalance(db, NG, MUSA), before);
});

test('counterfeit asset (same code, different issuer) is rejected', async (t) => {
  const { db, gw } = await setup(t);
  const i = await newContribution(db, gw);
  await pay(gw, i);
  gw.payments.at(-1).assetIssuer = fakeKey('FAKEISSUER');
  await pollOnce(db, gw);
  assert.equal((await intent(db, i.id)).status, 'WRONG_ASSET');
});

test("a reference paid into ANOTHER cooperative's treasury is not credited to either", async (t) => {
  const { db, gw } = await setup(t);
  const before = await memberBalance(db, NG, MUSA);
  const i = await newContribution(db, gw);
  await pay(gw, i, { to: TREASURY[KE] });
  const { processed } = await pollOnce(db, gw);
  assert.deepEqual(processed.map((p) => p.outcome), ['UNMATCHED']);
  assert.equal((await intent(db, i.id)).status, 'AWAITING_PAYMENT');
  assert.equal(await memberBalance(db, NG, MUSA), before);
});

test('EXPIRED quote: unpaid intent expires; a payment after expiry is LATE; a refreshed quote can be paid', async (t) => {
  const { db, gw } = await setup(t);
  const before = await memberBalance(db, NG, MUSA);
  const i = await newContribution(db, gw);
  await setStatus(db, i.id, 'AWAITING_PAYMENT', { quote_expires_at: past() });
  assert.equal(await expireStale(db), 1);
  assert.equal((await intent(db, i.id)).status, 'EXPIRED');

  await pay(gw, i);
  await pollOnce(db, gw);
  assert.equal((await intent(db, i.id)).status, 'LATE');
  assert.equal(await memberBalance(db, NG, MUSA), before);

  const second = await newContribution(db, gw);
  await setStatus(db, second.id, 'EXPIRED', { quote_expires_at: past() });
  const requoted = await refreshQuote(db, NG, second.id);
  assert.equal(requoted.status, 'AWAITING_PAYMENT');
  await pay(gw, requoted);
  await pollOnce(db, gw);
  assert.equal((await intent(db, second.id)).status, 'CONFIRMED');
});

test('DELAYED confirmation: a payment made in time but detected after expiry is still honoured', async (t) => {
  const { db, gw } = await setup(t);
  const i = await newContribution(db, gw);
  await pay(gw, i);                                          // on-chain time is inside the quote window
  await setStatus(db, i.id, 'EXPIRED', {});                  // ...but our watcher was down and the sweeper ran
  await pollOnce(db, gw);
  assert.equal((await intent(db, i.id)).status, 'CONFIRMED');
});

test('INVALID REFERENCES: malformed, unknown and unrelated transaction hashes are rejected with clear errors', async (t) => {
  const { db, gw } = await setup(t);
  const i = await newContribution(db, gw);
  await assert.rejects(checkByTxHash(db, gw, NG, i.id, 'not-a-hash'), { code: 'INVALID_REFERENCE' });
  await assert.rejects(markSubmitted(db, NG, i.id, 'not-a-hash'), { code: 'INVALID_REFERENCE' });
  await assert.rejects(checkByTxHash(db, gw, NG, i.id, 'ab'.repeat(32)), { code: 'REFERENCE_NOT_FOUND' });
  const elsewhere = await pay(gw, i, { to: fakeKey('SOMEONEELSE') });
  await assert.rejects(checkByTxHash(db, gw, NG, i.id, elsewhere.hash), { code: 'REFERENCE_MISMATCH' });
  assert.equal((await intent(db, i.id)).status, 'AWAITING_PAYMENT');
});

test('FAILED submission reported by the wallet moves the intent to FAILED and it can be re-quoted', async (t) => {
  const { db, gw } = await setup(t);
  const i = await newContribution(db, gw);
  assert.equal((await failIntent(db, NG, i.id, 'tx_insufficient_balance')).status, 'FAILED');
  assert.equal((await refreshQuote(db, NG, i.id)).status, 'AWAITING_PAYMENT');
});

test('LEDGER EXCEPTION: confirmed on-chain but not postable (loan already cleared) is parked, not lost', async (t) => {
  const { db, gw } = await setup(t);
  const full = await loanBalance(db, NG, LOAN);
  const mk = () => createIntent(db, gw, { tenantId: NG, memberId: MUSA, purpose: 'LOAN_REPAYMENT', loanId: LOAN, amountMinor: full });
  const a = await mk(); const b = await mk();
  await pay(gw, a); await pay(gw, b);
  await pollOnce(db, gw);
  assert.equal((await intent(db, a.id)).status, 'CONFIRMED');
  assert.equal((await intent(db, b.id)).status, 'LEDGER_EXCEPTION');
  assert.equal(await loanBalance(db, NG, LOAN), 0);
  assert.equal(await count(db, 'payment_events', "outcome = 'LEDGER_EXCEPTION'"), 1, 'evidence of the on-chain payment is kept');
});

test('validation: over-repayment and non-positive amounts are refused before any quote is issued', async (t) => {
  const { db, gw } = await setup(t);
  await assert.rejects(createIntent(db, gw, { tenantId: NG, memberId: MUSA, purpose: 'LOAN_REPAYMENT', loanId: LOAN, amountMinor: 99_999_999_999 }), { code: 'OVER_REPAYMENT' });
  await assert.rejects(newContribution(db, gw, 0), { code: 'BAD_AMOUNT' });
  await assert.rejects(newContribution(db, gw, 10.5), { code: 'BAD_AMOUNT' });
  await assert.rejects(createIntent(db, gw, { tenantId: KE, memberId: MUSA, purpose: 'CONTRIBUTION', amountMinor: 100 }), { code: 'NO_MEMBER' });
});

test('payment, ledger and anchoring states stay separate: an anchoring outage does not block or duplicate a payment', async (t) => {
  const { db, gw } = await setup(t);
  await anchorOutstanding(db, gw);
  const i = await newContribution(db, gw);
  await pay(gw, i);
  await pollOnce(db, gw);
  gw.failNext = { definitive: true };
  await anchorOutstanding(db, gw);
  const done = await intent(db, i.id);
  const anchorState = async () => (await db.one('SELECT anchor_status s FROM audit_events WHERE tx_id = $1', [done.ledger_tx_id])).s;
  assert.equal(done.status, 'CONFIRMED');
  assert.equal(await anchorState(), 'FAILED');
  await anchorOutstanding(db, gw);
  assert.equal(await anchorState(), 'ANCHORED');
  assert.equal(await count(db, 'ledger_transactions', 'payment_intent_id = $1', [i.id]), 1);
});

test('NON-CUSTODIAL WALLET: server stores only a public key; mock on-ramp needs an activated wallet with a trustline', async (t) => {
  const { db, gw } = await setup(t);
  const pk = fakeKey('MEMBERPHONE');
  await assert.rejects(registerWallet(db, NG, MUSA, 'SBADSECRETKEY', { validate: () => false }), { code: 'BAD_PUBLIC_KEY' });
  await registerWallet(db, NG, MUSA, pk, { validate: () => true });
  assert.equal((await walletStatus(db, gw, NG, MUSA)).exists, false);
  await activateOnTestnet(db, gw, NG, MUSA);
  await assert.rejects(mockOnRamp(db, gw, NG, MUSA, 2_000_000), { code: 'WALLET_NOT_READY' });
  gw.accounts.get(pk).trustsAsset = true;                     // the phone signed changeTrust
  const r = await mockOnRamp(db, gw, NG, MUSA, 2_000_000);
  assert.equal(r.simulated, true);
  const w = await walletStatus(db, gw, NG, MUSA);
  assert.equal(w.balances.KTUSD, '12.9032258');
  const cols = (await db.all("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'members'")).map((c) => c.column_name);
  assert.equal(cols.some((c) => /secret|seed|private/.test(c)), false, 'no column can hold a member secret key');
});
