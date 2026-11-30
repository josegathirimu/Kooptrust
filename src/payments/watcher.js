// Watches each cooperative's testnet treasury account for incoming payments (confirmation handling).
import { processPaymentEvent } from './processor.js';
import { expireStale, PaymentError, getIntent } from './intents.js';

async function toEvent(gateway, p) {
  const t = await gateway.getTransaction(p.txHash);
  return {
    sourceEventId: p.id, txHash: p.txHash, memo: t?.memoText ?? null, to: p.to, from: p.from,
    assetCode: p.assetCode, assetIssuer: p.assetIssuer, amountStroops: p.amountStroops,
    successful: p.successful && t?.successful !== false, createdAt: p.createdAt,
  };
}

const activeTenants = (db) => db.all("SELECT id, code, treasury_public_key, payments_cursor FROM tenants WHERE treasury_public_key IS NOT NULL AND status = 'ACTIVE'");

/** Called once at start-up: begin watching from "now" instead of replaying each account's old history. */
export async function initCursors(db, gateway) {
  if (!gateway.ready) return;
  for (const t of await activeTenants(db)) {
    if (t.payments_cursor) continue;
    const c = await gateway.latestPaymentCursor(t.treasury_public_key);
    if (c) await db.run('UPDATE tenants SET payments_cursor = $1 WHERE id = $2 AND payments_cursor IS NULL', [c, t.id]);
  }
}

/** One polling pass over every cooperative. Safe to run repeatedly and alongside manual checks. */
let polling = Promise.resolve();
export function pollOnce(db, gateway) {
  const run = polling.then(() => pollNow(db, gateway), () => pollNow(db, gateway));
  polling = run.catch(() => {});
  return run;
}

async function pollNow(db, gateway) {
  await expireStale(db);
  const processed = [];
  if (!gateway.ready) return { processed };
  for (const tenant of await activeTenants(db)) {
    const page = await gateway.listPayments(tenant.treasury_public_key, tenant.payments_cursor || undefined);
    for (const p of page.records) {
      if (p.to !== tenant.treasury_public_key) continue;
      processed.push(await processPaymentEvent(db, tenant, await toEvent(gateway, p), { channel: 'horizon-poll' }));
    }
    if (page.cursor && page.cursor !== tenant.payments_cursor) await db.run('UPDATE tenants SET payments_cursor = $1 WHERE id = $2', [page.cursor, tenant.id]);
  }
  return { processed };
}

/** A transaction hash supplied by the payer: validate the reference and process it through the same path. */
export async function checkByTxHash(db, gateway, tenantId, intentId, txHash) {
  const intent = await getIntent(db, tenantId, intentId);
  if (!intent) throw new PaymentError('NOT_FOUND', 'Payment not found.');
  const hash = String(txHash || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new PaymentError('INVALID_REFERENCE', 'That is not a valid Stellar transaction hash (64 hexadecimal characters).');
  const tenant = await db.one('SELECT id, treasury_public_key FROM tenants WHERE id = $1', [tenantId]);
  const payments = await gateway.paymentsForTransaction(hash);
  if (payments === null) throw new PaymentError('REFERENCE_NOT_FOUND', 'No transaction with that hash exists on Stellar testnet yet. If you just sent it, try again in a few seconds.');
  const mine = payments.filter((p) => p.to === tenant.treasury_public_key);
  if (!mine.length) throw new PaymentError('REFERENCE_MISMATCH', "That transaction does not pay your cooperative's account.");
  const results = [];
  for (const p of mine) results.push(await processPaymentEvent(db, tenant, await toEvent(gateway, p), { channel: 'manual-check' }));
  return { results, intent: await getIntent(db, tenantId, intentId) };
}
