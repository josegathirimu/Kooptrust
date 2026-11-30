// Each test gets its own PostgreSQL schema in the kooptrust_test database, seeded with both cooperatives.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { config } from '../src/config.js';
import { openDb } from '../src/db.js';
import { seed, sid } from '../src/seed.js';
import { FakeGateway, fakeKey } from '../src/stellar/fake-gateway.js';
import { createIntent } from '../src/payments/intents.js';
import { createApp } from '../src/app.js';

export const NG = sid('tenant:UNI');             // Unity Savings Cooperative (NGN)
export const KE = sid('tenant:UMJ');             // Umoja Savings SACCO (KES)
export const MUSA = sid('member:UNI:1');
export const LOAN = sid('loan:UNI:1');
export const WANJIRU = sid('member:UMJ:1');
export const TREASURY = { [NG]: fakeKey('TREASURYNG'), [KE]: fakeKey('TREASURYKE') };

export async function setup(t) {
  const schema = `t_${randomBytes(6).toString('hex')}`;
  const db = await openDb({ url: config.testDatabaseUrl, schema });
  const creds = await seed(db, { writeCredentials: false });
  for (const [id, key] of Object.entries(TREASURY)) await db.run('UPDATE tenants SET treasury_public_key = $1 WHERE id = $2', [key, id]);
  const gw = new FakeGateway();
  t.after(async () => { await db.run(`DROP SCHEMA ${schema} CASCADE`); await db.close(); });
  return { db, gw, creds, tenant: (id) => db.one('SELECT * FROM tenants WHERE id = $1', [id]) };
}

export const newContribution = (db, gw, amountMinor = 1_000_000) =>
  createIntent(db, gw, { tenantId: NG, memberId: MUSA, purpose: 'CONTRIBUTION', amountMinor });

/** Plays the member's phone wallet: a payment that matches (or deliberately breaks) the instructions. */
export const pay = (gw, intent, over = {}) => gw.sendPayment({
  fromSecret: 'S-MEMBER-PHONE', to: intent.destination, assetCode: intent.asset_code,
  amountStroops: intent.asset_amount_stroops, memoText: intent.memo, ...over,
});

export const count = async (db, table, where = 'true', args = []) => (await db.one(`SELECT COUNT(*)::int n FROM ${table} WHERE ${where}`, args)).n;

/** Start the real HTTP API on a random port and return a tiny client. */
export async function startApi(t, db, gw) {
  const server = http.createServer(createApp({ db, gateway: gw }).handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  return async (method, path, { token, body } = {}) => {
    const res = await fetch(base + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
}
