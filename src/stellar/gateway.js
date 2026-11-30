// Blockchain Gateway - the ONLY module that talks to Stellar. Everything else depends on this interface,
// so tests can swap in FakeGateway and the product keeps working if Stellar is unavailable.
import fs from 'node:fs';
import * as Stellar from '@stellar/stellar-sdk';
import { config, assertTestnet } from '../config.js';
import { toStroops, fromStroops } from './amounts.js';

const { Horizon, Keypair, TransactionBuilder, Operation, Asset, Memo, StrKey, BASE_FEE } = Stellar;

export const isValidPublicKey = (pk) => typeof pk === 'string' && StrKey.isValidEd25519PublicKey(pk);

export function loadKeys(file = config.keysPath) {
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function wrapError(err) {
  const status = err?.response?.status;
  const codes = err?.response?.data?.extras?.result_codes;
  const detail = codes ? JSON.stringify(codes) : (err?.response?.data?.title || err?.message || String(err));
  const e = new Error(status ? `Horizon ${status}: ${detail}` : detail);
  // 4xx (other than timeouts / rate limits) means the network rejected the transaction: it did not apply.
  e.definitive = !!status && status >= 400 && status < 500 && status !== 408 && status !== 429;
  e.status = status;
  return e;
}

const mapTx = (r) => ({
  hash: r.hash,
  successful: r.successful !== false,
  memoType: r.memo_type,
  memoText: r.memo_type === 'text' ? (r.memo ?? '') : null,
  memoHex: r.memo_type === 'hash' && r.memo ? Buffer.from(r.memo, 'base64').toString('hex') : null,
  ledger: typeof r.ledger_attr === 'number' ? r.ledger_attr : (typeof r.ledger === 'number' ? r.ledger : null),
  createdAt: r.created_at,
  source: r.source_account,
});

const mapPayment = (r) => ({
  id: String(r.id),
  pagingToken: r.paging_token,
  opType: r.type,
  from: r.from ?? r.funder ?? r.source_account,
  to: r.to ?? r.account,
  assetCode: r.asset_type === 'native' ? 'XLM' : r.asset_code,
  assetIssuer: r.asset_type === 'native' ? null : r.asset_issuer,
  amountStroops: toStroops(r.amount ?? r.starting_balance ?? '0'),
  txHash: r.transaction_hash,
  successful: r.transaction_successful !== false,
  createdAt: r.created_at,
});

export class StellarGateway {
  constructor({ keys = loadKeys(), horizonUrl = config.stellar.horizonUrl, passphrase = config.stellar.passphrase } = {}) {
    assertTestnet(passphrase, horizonUrl);
    this.keys = keys;
    this.passphrase = passphrase;
    this.server = new Horizon.Server(horizonUrl);
    this.network = config.stellar.network;
  }

  get ready() { return !!(this.keys?.issuer && this.keys?.anchor); }
  get issuerPublicKey() { return this.keys.issuer.publicKey; }
  get issuerSecret() { return this.keys.issuer.secret; }
  explorerTx(hash) { return config.stellar.explorerTx(hash); }

  asset() { return new Asset(config.asset.code, this.keys.issuer.publicKey); }

  async #build(sourceSecret, ops, memo) {
    const kp = Keypair.fromSecret(sourceSecret);
    const account = await this.server.loadAccount(kp.publicKey());
    let b = new TransactionBuilder(account, { fee: String(Number(BASE_FEE) * 10), networkPassphrase: this.passphrase });
    for (const op of ops) b = b.addOperation(op);
    if (memo) b = b.addMemo(memo);
    const tx = b.setTimeout(config.stellar.txTimeoutSeconds).build();
    tx.sign(kp);
    // tx.hash() is a Uint8Array in current SDKs; wrap it so we always store 64 hex characters.
    return { hash: Buffer.from(tx.hash()).toString('hex'), tx };
  }

  /** Anchor transaction: MemoHash = Merkle root, plus a data entry carrying the same 32 bytes. No PII. */
  async buildAnchorTx(rootHex) {
    try {
      const root = Buffer.from(rootHex, 'hex');
      return await this.#build(this.keys.anchor.secret,
        [Operation.manageData({ name: config.stellar.anchorDataKey, value: root })], Memo.hash(rootHex));
    } catch (err) { throw wrapError(err); }
  }

  async submitTransaction(built) {
    try {
      const res = await this.server.submitTransaction(built.tx);
      return { hash: res.hash ?? built.hash, ledger: res.ledger ?? null, successful: res.successful !== false, memoHex: null };
    } catch (err) { throw wrapError(err); }
  }

  async getTransaction(hash) {
    try {
      return mapTx(await this.server.transactions().transaction(hash).call());
    } catch (err) {
      if (err?.response?.status === 404 || err?.name === 'NotFoundError') return null;
      throw wrapError(err);
    }
  }

  /** Payments received by an account, oldest first, after `cursor`. */
  async listPayments(account, cursor) {
    try {
      let q = this.server.payments().forAccount(account).order('asc').limit(100);
      if (cursor) q = q.cursor(cursor);
      const page = await q.call();
      const records = page.records.filter((r) => r.type === 'payment').map(mapPayment);
      const last = page.records.at(-1);
      return { records, cursor: last ? last.paging_token : cursor };
    } catch (err) { throw wrapError(err); }
  }

  /** Paging token of the newest payment, so a fresh database ignores the account's older history. */
  async latestPaymentCursor(account) {
    try {
      const page = await this.server.payments().forAccount(account).order('desc').limit(1).call();
      return page.records[0]?.paging_token ?? null;
    } catch (err) { throw wrapError(err); }
  }

  async paymentsForTransaction(hash) {
    try {
      const page = await this.server.payments().forTransaction(hash).limit(100).call();
      return page.records.filter((r) => r.type === 'payment').map(mapPayment);
    } catch (err) {
      if (err?.response?.status === 404 || err?.name === 'NotFoundError') return null;
      throw wrapError(err);
    }
  }

  /** Server-side payments from platform accounts only (e.g. the test-asset issuer for the mock on-ramp). */
  async sendPayment({ fromSecret, to, assetCode, amountStroops, memoText }) {
    try {
      const asset = assetCode === 'XLM' ? Asset.native() : this.asset();
      const built = await this.#build(fromSecret,
        [Operation.payment({ destination: to, asset, amount: fromStroops(amountStroops) })],
        memoText ? Memo.text(memoText) : null);
      const res = await this.server.submitTransaction(built.tx);
      return { hash: res.hash ?? built.hash, ledger: res.ledger ?? null };
    } catch (err) { throw wrapError(err); }
  }

  /** Balances of any account. Returns { exists:false } for an account that is not yet created on-chain. */
  async balances(publicKey) {
    try {
      const acct = await this.server.loadAccount(publicKey);
      const out = { exists: true, trustsAsset: false };
      for (const b of acct.balances) {
        if (b.asset_type === 'native') out.XLM = toStroops(b.balance);
        else if (b.asset_issuer === this.keys.issuer.publicKey && b.asset_code === config.asset.code) { out[b.asset_code] = toStroops(b.balance); out.trustsAsset = true; }
      }
      return out;
    } catch (err) {
      if (err?.response?.status === 404 || err?.name === 'NotFoundError') return { exists: false, trustsAsset: false };
      throw wrapError(err);
    }
  }

  // ---- one-time testnet setup helpers -------------------------------------------------------------
  async friendbot(publicKey) {
    const res = await fetch(`${config.stellar.friendbotUrl}?addr=${encodeURIComponent(publicKey)}`);
    if (!res.ok) {
      const body = await res.text();
      if (!/already funded|op_already_exists|createAccountAlreadyExist/i.test(body)) throw new Error(`Friendbot ${res.status}: ${body.slice(0, 200)}`);
    }
  }

  async trustAsset(secret) {
    try {
      const built = await this.#build(secret, [Operation.changeTrust({ asset: this.asset() })]);
      return (await this.server.submitTransaction(built.tx)).hash;
    } catch (err) { throw wrapError(err); }
  }
}
