// Sign-in, roles and tenant isolation, exercised through the real HTTP API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, startApi, NG, KE, MUSA, count } from './helpers.js';
import { postTransaction } from '../src/ledger/ledger.js';
import { fakeKey } from '../src/stellar/fake-gateway.js';

const staff = (creds, coop, role) => creds.staff.find((s) => s.cooperative.startsWith(coop) && s.role === role);
const invite = (creds, name) => creds.invitations.find((i) => i.member === name);

async function world(t) {
  const ctx = await setup(t);
  const api = await startApi(t, ctx.db, ctx.gw);
  const login = async (coop, role) => {
    const s = staff(ctx.creds, coop, role);
    return (await api('POST', '/auth/staff/login', { body: { email: s.email, password: s.password } })).body.token;
  };
  const joinAs = async (name, pin = '482915') => {
    const i = invite(ctx.creds, name);
    return (await api('POST', '/auth/member/accept-invitation', { body: { phone: i.phone, code: i.code, pin } })).body.token;
  };
  return { ...ctx, api, login, joinAs };
}

test('every data route refuses requests without a valid session', async (t) => {
  const { api } = await world(t);
  for (const p of ['/admin/overview', '/admin/members', '/admin/transactions', '/admin/payments', '/admin/audit', '/member/home', '/member/wallet', '/auth/session']) {
    assert.equal((await api('GET', p)).status, 401, p);
    assert.equal((await api('GET', p, { token: 'made-up-token' })).status, 401, p);
  }
});

test('staff sign-in: wrong password is rejected, repeated failures lock the account', async (t) => {
  const { api, creds } = await world(t);
  const s = staff(creds, 'Unity', 'TREASURER');
  for (let i = 0; i < 5; i++) assert.equal((await api('POST', '/auth/staff/login', { body: { email: s.email, password: 'wrong' } })).status, 401);
  const locked = await api('POST', '/auth/staff/login', { body: { email: s.email, password: s.password } });
  assert.equal(locked.status, 429);
  assert.equal(locked.body.error.code, 'LOCKED');
});

test('passwords, PINs, tokens and invitation codes are never stored in clear text', async (t) => {
  const { db, creds, login, joinAs } = await world(t);
  const token = await login('Unity', 'TREASURER');
  await joinAs('Musa Ibrahim', '482915');
  const dump = JSON.stringify([await db.all('SELECT * FROM users'), await db.all('SELECT * FROM sessions'), await db.all('SELECT * FROM invitations')]);
  assert.equal(dump.includes(token), false);
  assert.equal(dump.includes('482915'), false);
  for (const s of creds.staff) assert.equal(dump.includes(s.password), false);
  for (const i of creds.invitations) assert.equal(dump.includes(i.code), false);
});

test('member onboarding: invitation + phone + PIN, single use, weak PINs refused, then PIN login works', async (t) => {
  const { api, creds } = await world(t);
  const i = invite(creds, 'Musa Ibrahim');
  const accept = (body) => api('POST', '/auth/member/accept-invitation', { body });
  assert.equal((await accept({ phone: '+2348000000000', code: i.code, pin: '482915' })).body.error.code, 'BAD_INVITE');
  assert.equal((await accept({ phone: i.phone, code: i.code, pin: '111111' })).body.error.code, 'WEAK_PIN');
  assert.equal((await accept({ phone: i.phone, code: i.code, pin: '123456' })).body.error.code, 'WEAK_PIN');
  const ok = await accept({ phone: '0803 000 0101', code: i.code.toLowerCase(), pin: '482915' });   // local phone format is accepted
  assert.equal(ok.status, 200);
  assert.equal((await accept({ phone: i.phone, code: i.code, pin: '482915' })).body.error.code, 'INVITE_USED');

  assert.equal((await api('POST', '/auth/member/login', { body: { phone: i.phone, pin: '000000' } })).status, 401);
  const login = await api('POST', '/auth/member/login', { body: { phone: i.phone, pin: '482915' } });
  const home = await api('GET', '/member/home', { token: login.body.token });
  assert.equal(home.body.member.fullName, 'Musa Ibrahim');
  assert.equal(home.body.tenant.currency, 'NGN');
  assert.equal(home.body.member.status, 'ACTIVE');
});

test('RBAC: each role can do only what its permissions allow', async (t) => {
  const { api, login, joinAs } = await world(t);
  const teller = await login('Unity', 'TELLER'), treasurer = await login('Unity', 'TREASURER'), auditor = await login('Unity', 'AUDITOR');
  const member = await joinAs('Musa Ibrahim');
  const deposit = { memberId: MUSA, type: 'DEPOSIT', amountMinor: 50_000, method: 'CASH', idempotencyKey: 'rbac-1' };

  const posted = await api('POST', '/admin/teller/transactions', { token: teller, body: deposit });
  assert.equal(posted.status, 200);
  assert.equal((await api('POST', '/admin/teller/transactions', { token: auditor, body: deposit })).status, 403);
  assert.equal((await api('POST', '/admin/teller/transactions', { token: treasurer, body: deposit })).status, 403);
  assert.equal((await api('POST', '/admin/teller/transactions', { token: member, body: deposit })).status, 403);

  assert.equal((await api('POST', `/admin/transactions/${posted.body.id}/reverse`, { token: teller, body: { reason: 'x' } })).status, 403);
  assert.equal((await api('POST', '/admin/audit/anchor-now', { token: auditor })).status, 403);
  assert.equal((await api('GET', '/admin/audit', { token: auditor })).status, 200);
  assert.equal((await api('GET', '/admin/payments', { token: teller })).status, 403);
  assert.equal((await api('POST', `/admin/transactions/${posted.body.id}/reverse`, { token: treasurer, body: { reason: 'Posted to the wrong member' } })).status, 200);

  assert.equal((await api('GET', '/admin/members', { token: member })).status, 403);
  assert.equal((await api('GET', '/member/home', { token: teller })).status, 403);
});

test('staff-assisted entries record who acted, and the audit log keeps it', async (t) => {
  const { db, api, login } = await world(t);
  const teller = await login('Unity', 'TELLER');
  const r = await api('POST', '/admin/teller/transactions', { token: teller, body: { memberId: MUSA, type: 'DEPOSIT', amountMinor: 75_000, method: 'MOBILE_MONEY', idempotencyKey: 'who-1' } });
  const tx = await db.one('SELECT recorded_by, recorded_by_user FROM ledger_transactions WHERE id = $1', [r.body.id]);
  assert.equal(tx.recorded_by, 'Amina Yusuf (Teller)');
  assert.ok(tx.recorded_by_user);
  assert.equal(await count(db, 'activity_log', "action = 'TELLER_TRANSACTION_POSTED' AND actor_user = $1", [tx.recorded_by_user]), 1);
});

test('TENANT ISOLATION: staff of one cooperative can never read or change another cooperative\'s data', async (t) => {
  const { db, api, login } = await world(t);
  const ke = await login('Umoja', 'COOP_ADMIN'), ng = await login('Unity', 'COOP_ADMIN');
  const ngTx = (await api('GET', '/admin/transactions', { token: ng })).body;
  const keTx = (await api('GET', '/admin/transactions', { token: ke })).body;
  assert.ok(ngTx.length > 0 && keTx.length > 0);
  assert.ok(ngTx.every((x) => x.receiptNo.startsWith('UNI-')));
  assert.ok(keTx.every((x) => x.receiptNo.startsWith('UMJ-')));
  assert.ok((await api('GET', '/admin/members', { token: ke })).body.every((m) => m.memberNo.startsWith('UMJ-')));

  const victim = ngTx[0].id;
  assert.equal((await api('GET', `/admin/transactions/${victim}`, { token: ke })).status, 404);
  assert.equal((await api('GET', `/admin/transactions/${victim}/verify`, { token: ke })).body.status, 'NOT_FOUND');
  assert.equal((await api('GET', `/admin/transactions/${victim}/proof-pack`, { token: ke })).status, 404);
  assert.equal((await api('POST', `/admin/transactions/${victim}/reverse`, { token: ke, body: { reason: 'cross-tenant attempt' } })).status, 400);
  assert.equal((await api('POST', '/admin/teller/transactions', { token: ke, body: { memberId: MUSA, type: 'DEPOSIT', amountMinor: 100, method: 'CASH', idempotencyKey: 'x-tenant' } })).body.error.code, 'NO_MEMBER');
  assert.equal(await count(db, 'ledger_transactions', 'reverses_id = $1', [victim]), 0);
  assert.equal((await api('GET', '/admin/overview', { token: ke })).body.tenant.currency, 'KES');
});

test('MEMBER ISOLATION: a member sees only their own records, even inside the same cooperative', async (t) => {
  const { db, gw, api, joinAs } = await world(t);
  const musa = await joinAs('Musa Ibrahim'), aisha = await joinAs('Aisha Bello', '739104');
  const mine = (await api('GET', '/member/home', { token: musa })).body.transactions;
  assert.ok(mine.length >= 3);
  assert.equal((await api('GET', `/member/transactions/${mine[0].id}`, { token: aisha })).status, 404);
  assert.equal((await api('GET', `/member/transactions/${mine[0].id}/verify`, { token: aisha })).status, 404);

  await db.run('UPDATE members SET wallet_public_key = $1 WHERE id = $2', [fakeKey('X'), MUSA]);
  const pay = await api('POST', '/member/payments', { token: musa, body: { purpose: 'CONTRIBUTION', amountMinor: 1_000_000 } });
  assert.equal(pay.status, 200);
  assert.equal((await api('GET', `/member/payments/${pay.body.id}`, { token: aisha })).status, 404);
  assert.equal((await api('POST', `/member/payments/${pay.body.id}/failed`, { token: aisha, body: {} })).status, 404);
  assert.equal((await api('GET', '/member/payments', { token: aisha })).body.length, 0);
  // a member cannot name someone else's loan
  const loanOfMusa = (await api('GET', '/member/home', { token: musa })).body.member.loans[0].id;
  assert.equal((await api('POST', '/member/payments', { token: aisha, body: { purpose: 'LOAN_REPAYMENT', loanId: loanOfMusa, amountMinor: 100 } })).body.error.code, 'NO_LOAN');
  assert.equal(gw.payments.length, 0);
});

test('public receipt check works without sign-in and exposes no member data', async (t) => {
  const { db, api } = await world(t);
  const tx = await postTransaction(db, { tenantId: KE, type: 'DEPOSIT', memberId: (await db.one('SELECT id FROM members WHERE tenant_id = $1 LIMIT 1', [KE])).id, amountMinor: 10_000, method: 'CASH', idempotencyKey: 'pub-1' });
  const r = await api('GET', `/public/verify/${tx.receipt_no}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'PENDING');
  assert.equal(r.body.cooperative, 'Umoja Savings SACCO');
  assert.equal(/Wanjiru|Kamau|\+254|member/i.test(JSON.stringify(r.body)), false);
  assert.equal((await api('GET', '/public/verify/UMJ-00000000-9999')).body.status, 'NOT_FOUND');
});

test('logout revokes the session immediately', async (t) => {
  const { api, login } = await world(t);
  const token = await login('Unity', 'AUDITOR');
  assert.equal((await api('GET', '/auth/session', { token })).status, 200);
  await api('POST', '/auth/logout', { token });
  assert.equal((await api('GET', '/auth/session', { token })).status, 401);
});
