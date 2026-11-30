// Member wallets are NON-CUSTODIAL: the key pair is created and kept on the member's phone.
// The server only ever stores the PUBLIC key, and never signs on a member's behalf.
import { config } from '../config.js';
import { logActivity } from '../db.js';
import { isValidPublicKey } from '../stellar/gateway.js';
import { STROOPS, fromStroops } from '../stellar/amounts.js';
import { PaymentError } from './intents.js';
import { recordRampOrder } from './ramp-mock.js';

const member = (db, tenantId, memberId) => db.one('SELECT * FROM members WHERE id = $1 AND tenant_id = $2', [memberId, tenantId]);

export async function registerWallet(db, tenantId, memberId, publicKey, { validate = isValidPublicKey } = {}) {
  if (!validate(publicKey)) throw new PaymentError('BAD_PUBLIC_KEY', 'That is not a valid Stellar public key.');
  const m = await member(db, tenantId, memberId);
  if (!m) throw new PaymentError('NO_MEMBER', 'Member not found.');
  await db.run('UPDATE members SET wallet_public_key = $1, wallet_registered_at = now() WHERE id = $2 AND tenant_id = $3', [publicKey, memberId, tenantId]);
  await logActivity(db, { tenantId, actor: `member:${m.member_no}`, action: m.wallet_public_key ? 'WALLET_REPLACED' : 'WALLET_REGISTERED', entity: 'member', entityId: memberId, detail: { publicKey } });
  return { publicKey };
}

/** Everything the phone needs to build and sign transactions itself. */
export async function walletStatus(db, gateway, tenantId, memberId) {
  const m = await member(db, tenantId, memberId);
  const base = {
    network: config.stellar.network, networkPassphrase: config.stellar.passphrase, horizonUrl: config.stellar.horizonUrl,
    asset: { code: config.asset.code, issuer: gateway.ready ? gateway.issuerPublicKey : null },
    publicKey: m?.wallet_public_key ?? null, exists: false, trustsAsset: false, balances: {},
    explorerUrl: m?.wallet_public_key ? config.stellar.explorerAccount(m.wallet_public_key) : null,
  };
  if (!m?.wallet_public_key || !gateway.ready) return base;
  try {
    const b = await gateway.balances(m.wallet_public_key);
    return { ...base, exists: b.exists, trustsAsset: b.trustsAsset, balances: { XLM: fromStroops(b.XLM || 0), [config.asset.code]: fromStroops(b[config.asset.code] || 0) } };
  } catch { return { ...base, unavailable: true }; }
}

/** Testnet only: create and fund the member's account with test XLM so it can hold a trustline. */
export async function activateOnTestnet(db, gateway, tenantId, memberId) {
  const m = await member(db, tenantId, memberId);
  if (!m?.wallet_public_key) throw new PaymentError('NO_WALLET', 'Set up your wallet first.');
  await gateway.friendbot(m.wallet_public_key);
  return walletStatus(db, gateway, tenantId, memberId);
}

/**
 * MOCK ON-RAMP (simulated): "buy" test asset with local currency. The local-currency leg is simulated;
 * the asset leg is a real testnet payment from the platform's test issuer to the member's own wallet.
 */
export async function mockOnRamp(db, gateway, tenantId, memberId, fiatMinor) {
  if (!Number.isInteger(fiatMinor) || fiatMinor <= 0) throw new PaymentError('BAD_AMOUNT', 'Enter an amount greater than zero.');
  const m = await member(db, tenantId, memberId);
  const tenant = await db.one('SELECT * FROM tenants WHERE id = $1', [tenantId]);
  if (!m?.wallet_public_key) throw new PaymentError('NO_WALLET', 'Set up your wallet first.');
  const assetStroops = Math.floor((fiatMinor * STROOPS) / tenant.ramp_rate_minor_per_asset);
  if (assetStroops <= 0) throw new PaymentError('BAD_AMOUNT', 'That amount is too small to convert.');
  let sent;
  try {
    sent = await gateway.sendPayment({ fromSecret: gateway.issuerSecret, to: m.wallet_public_key, assetCode: config.asset.code, amountStroops: assetStroops, memoText: 'MOCK ONRAMP' });
  } catch (err) {
    if (/op_no_trust|op_no_destination/.test(err.message)) throw new PaymentError('WALLET_NOT_READY', `Your wallet is not ready to hold ${config.asset.code} yet. Finish wallet setup and try again.`);
    throw new PaymentError('ONRAMP_FAILED', 'The top-up could not be completed. Nothing was charged. Try again.');
  }
  const id = await recordRampOrder(db, {
    tenantId, kind: 'ONRAMP', memberId, fiatMinor, currency: tenant.currency, assetCode: config.asset.code, assetStroops,
    rate: tenant.ramp_rate_minor_per_asset, feeMinor: 0, stellarTxHash: sent.hash,
    note: `Simulated ${tenant.mobile_money_label} collection. The test asset was issued on testnet; no real money was collected.`,
  });
  return { id, hash: sent.hash, assetAmount: fromStroops(assetStroops), explorerUrl: config.stellar.explorerTx(sent.hash), simulated: true };
}
