// MOCK on-ramp / off-ramp provider.  *** SIMULATED - NO LIVE FIAT PROVIDER IS INTEGRATED ***
// It implements the provider interface (quote, record order) at a fixed per-cooperative rate so the rest
// of the payment flow is real. Swapping in a licensed provider means replacing this module only.
import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { STROOPS } from '../stellar/amounts.js';

export const RAMP_PROVIDER = config.ramp.provider;

/** Quote: how much test asset must be sent so that `amountMinor` of local currency is credited. */
export function quote(amountMinor, { rate, feeMinor, ttl = config.ramp.quoteTtlSeconds, now = Date.now() }) {
  return {
    quoteId: `MOCKQ-${randomUUID().slice(0, 8).toUpperCase()}`,
    rateMinorPerAsset: rate,
    feeMinor,
    assetStroops: Math.ceil(((amountMinor + feeMinor) * STROOPS) / rate),
    expiresAt: new Date(now + ttl * 1000).toISOString(),
    provider: RAMP_PROVIDER,
    simulated: true,
  };
}

/** Local-currency value (minor units) of an asset amount at a quoted rate, rounded down. */
export const fiatValue = (stroops, rate) => Math.floor((stroops * rate) / STROOPS);

export async function recordRampOrder(db, o) {
  const id = `MOCKR-${randomUUID().slice(0, 8).toUpperCase()}`;
  await db.run(`INSERT INTO ramp_orders(id, tenant_id, kind, provider, simulated, intent_id, member_id, fiat_minor, currency, asset_code,
      asset_stroops, rate_minor_per_asset, fee_minor, status, stellar_tx_hash, note, created_at)
      VALUES ($1,$2,$3,$4,true,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
  [id, o.tenantId, o.kind, RAMP_PROVIDER, o.intentId ?? null, o.memberId ?? null, o.fiatMinor, o.currency, o.assetCode,
    o.assetStroops, o.rate, o.feeMinor ?? 0, o.status ?? 'SIMULATED_SETTLED', o.stellarTxHash ?? null, o.note ?? null, new Date().toISOString()]);
  return id;
}
