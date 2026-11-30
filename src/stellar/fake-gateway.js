// In-memory stand-in for StellarGateway, used by the automated tests (no network needed).
import { createHash, randomBytes } from 'node:crypto';

export const fakeKey = (n) => `G${n.toUpperCase().replace(/[^A-Z2-7]/g, '').padEnd(55, 'A')}`.slice(0, 56);

export class FakeGateway {
  constructor() {
    this.network = 'TESTNET';
    this.keys = { issuer: { publicKey: fakeKey('ISSUER'), secret: 'S-ISSUER' }, anchor: { publicKey: fakeKey('ANCHOR'), secret: 'S-ANCHOR' } };
    this.txs = new Map();
    this.payments = [];
    this.accounts = new Map();     // publicKey -> { XLM, KTUSD, trustsAsset }
    this.ledger = 1000;
    this.opSeq = 5000;
    this.failNext = null;          // { definitive: boolean, message }
    this.loseNextResponse = false; // transaction lands on-chain but the caller sees a timeout
    this.offline = false;
  }

  get ready() { return true; }
  get issuerPublicKey() { return this.keys.issuer.publicKey; }
  get issuerSecret() { return this.keys.issuer.secret; }
  explorerTx(hash) { return `https://stellar.expert/explorer/testnet/tx/${hash}`; }

  #check() { if (this.offline) throw Object.assign(new Error('network unreachable'), { definitive: false }); }

  async buildAnchorTx(rootHex) {
    this.#check();
    const hash = createHash('sha256').update(rootHex).update(randomBytes(8)).digest('hex');
    return { hash, rootHex };
  }

  async submitTransaction(built) {
    this.#check();
    if (this.failNext) {
      const f = this.failNext; this.failNext = null;
      throw Object.assign(new Error(f.message || 'Horizon 400: {"transaction":"tx_bad_seq"}'), { definitive: !!f.definitive });
    }
    const rec = { hash: built.hash, successful: true, memoType: 'hash', memoHex: built.rootHex, memoText: null, ledger: ++this.ledger, createdAt: new Date().toISOString() };
    this.txs.set(built.hash, rec);
    if (this.loseNextResponse) {
      this.loseNextResponse = false;
      throw Object.assign(new Error('Horizon 504: timeout'), { definitive: false });
    }
    return rec;
  }

  async getTransaction(hash) { this.#check(); return this.txs.get(hash) ?? null; }

  /** Tests use this both for platform payments and to play the part of a member's on-device wallet. */
  async sendPayment({ fromSecret, from = null, to, assetCode, amountStroops, memoText, createdAt }) {
    this.#check();
    const acct = this.accounts.get(to);
    if (fromSecret === 'S-ISSUER' && assetCode !== 'XLM' && acct && !acct.trustsAsset) {
      throw Object.assign(new Error('Horizon 400: {"operations":["op_no_trust"]}'), { definitive: true });
    }
    const hash = randomBytes(32).toString('hex');
    const at = createdAt || new Date().toISOString();
    this.txs.set(hash, { hash, successful: true, memoType: memoText ? 'text' : 'none', memoText: memoText ?? null, memoHex: null, ledger: ++this.ledger, createdAt: at });
    const id = String(++this.opSeq);
    this.payments.push({
      id, pagingToken: id, opType: 'payment', from: from || (fromSecret === 'S-ISSUER' ? this.keys.issuer.publicKey : fakeKey('PAYER')), to,
      assetCode, assetIssuer: assetCode === 'XLM' ? null : this.keys.issuer.publicKey, amountStroops, txHash: hash, successful: true, createdAt: at,
    });
    if (acct && assetCode !== 'XLM') acct[assetCode] = (acct[assetCode] || 0) + amountStroops;
    return { hash, ledger: this.ledger };
  }

  async listPayments(account, cursor) {
    this.#check();
    const records = this.payments.filter((p) => p.to === account && (!cursor || Number(p.pagingToken) > Number(cursor)));
    return { records, cursor: records.at(-1)?.pagingToken ?? cursor };
  }

  async latestPaymentCursor(account) { return this.payments.filter((p) => p.to === account).at(-1)?.pagingToken ?? null; }

  async paymentsForTransaction(hash) {
    this.#check();
    if (!this.txs.has(hash)) return null;
    return this.payments.filter((p) => p.txHash === hash);
  }

  async balances(publicKey) {
    this.#check();
    const a = this.accounts.get(publicKey);
    return a ? { exists: true, ...a } : { exists: false, trustsAsset: false };
  }

  async friendbot(publicKey) { this.#check(); if (!this.accounts.has(publicKey)) this.accounts.set(publicKey, { XLM: 10_000 * 1e7, trustsAsset: false }); }
}
