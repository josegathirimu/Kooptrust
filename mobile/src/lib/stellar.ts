// On-device Stellar wallet logic. NO React Native imports here on purpose: this exact file is also
// run by the server-side end-to-end script (scripts/e2e-testnet.js) so the phone's signing code is
// tested against live testnet.
//
// The secret key is created on the device and never leaves it. Transactions are built and signed here,
// then submitted straight to Horizon. The KoopTrust server only ever learns the public key.
import { Keypair, TransactionBuilder, Operation, Asset, Memo, Account, StrKey } from '@stellar/stellar-base';

export type Network = { horizonUrl: string; networkPassphrase: string };
export type AssetRef = { code: string; issuer: string };
export type SubmitResult = { hash: string; ledger: number | null };

const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const FEE = '1000';            // stroops per operation (well above the minimum, still a fraction of a cent)
const TIMEOUT_SECONDS = 60;

export class WalletError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

/** This phase is testnet-only: refuse to sign for any other network. */
function assertTestnet(net: Network) {
  if (net.networkPassphrase !== TESTNET_PASSPHRASE) throw new WalletError('WRONG_NETWORK', 'This app can only sign for the Stellar test network.');
}

export function createKeypair(): { publicKey: string; secret: string } {
  const kp = Keypair.random();
  return { publicKey: kp.publicKey(), secret: kp.secret() };
}

export function publicKeyFromSecret(secret: string): string {
  const s = secret.trim();
  if (!StrKey.isValidEd25519SecretSeed(s)) throw new WalletError('BAD_SECRET', 'That is not a valid recovery key. It starts with S and has 56 characters.');
  return Keypair.fromSecret(s).publicKey();
}

export const isValidPublicKey = (pk: string) => StrKey.isValidEd25519PublicKey(pk);

async function horizon(net: Network, path: string, init?: RequestInit): Promise<any> {
  let res: Response;
  try {
    res = await fetch(net.horizonUrl.replace(/\/$/, '') + path, init);
  } catch {
    throw new WalletError('NETWORK', 'Could not reach the Stellar network. Check your connection and try again.');
  }
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const codes = body?.extras?.result_codes;
    throw Object.assign(new WalletError(res.status === 404 ? 'NOT_FOUND' : 'HORIZON', explain(codes) || body?.title || `Stellar returned ${res.status}`), { status: res.status, resultCodes: codes });
  }
  return body;
}

/** Plain-language versions of the result codes a member can actually hit. */
function explain(codes: any): string | null {
  if (!codes) return null;
  const all = [codes.transaction, ...(codes.operations || [])].filter(Boolean);
  if (all.includes('op_underfunded')) return 'Your wallet does not have enough of this asset. Add funds and try again.';
  if (all.includes('op_no_trust') || all.includes('op_src_no_trust')) return 'Your wallet is not set up to hold this asset yet. Finish wallet setup first.';
  if (all.includes('op_no_destination')) return 'The destination account does not exist on the network.';
  if (all.includes('tx_insufficient_balance') || all.includes('op_low_reserve')) return 'Your wallet does not have enough test XLM to cover the network fee.';
  if (all.includes('tx_too_late')) return 'The payment took too long to send and expired. Nothing was taken. Try again.';
  if (all.includes('tx_bad_seq')) return 'Another payment from this wallet is still being processed. Wait a few seconds and try again.';
  return `The network rejected the transaction (${all.join(', ')}).`;
}

export type AccountState = { exists: boolean; trustsAsset: boolean; balances: Record<string, string>; sequence?: string };

export async function loadAccountState(net: Network, publicKey: string, asset: AssetRef): Promise<AccountState> {
  try {
    const a = await horizon(net, `/accounts/${publicKey}`);
    const out: AccountState = { exists: true, trustsAsset: false, balances: {}, sequence: a.sequence };
    for (const b of a.balances || []) {
      if (b.asset_type === 'native') out.balances.XLM = b.balance;
      else if (b.asset_code === asset.code && b.asset_issuer === asset.issuer) { out.balances[asset.code] = b.balance; out.trustsAsset = true; }
    }
    return out;
  } catch (err: any) {
    if (err?.code === 'NOT_FOUND') return { exists: false, trustsAsset: false, balances: {} };
    throw err;
  }
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Standard base64 of raw bytes, with no dependency on Buffer behaviour in the JS engine. */
export function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? B64[c & 63] : '=';
  }
  return out;
}

async function buildSignSubmit(net: Network, secret: string, ops: any[], memoText?: string | null): Promise<SubmitResult> {
  assertTestnet(net);
  const kp = Keypair.fromSecret(secret);
  const acct = await horizon(net, `/accounts/${kp.publicKey()}`).catch((err: any) => {
    if (err?.code === 'NOT_FOUND') throw new WalletError('NOT_ACTIVATED', 'Your wallet is not active on the network yet. Finish wallet setup first.');
    throw err;
  });
  let builder = new TransactionBuilder(new Account(kp.publicKey(), acct.sequence), { fee: FEE, networkPassphrase: net.networkPassphrase });
  for (const op of ops) builder = builder.addOperation(op);
  if (memoText) builder = builder.addMemo(Memo.text(memoText));
  const tx = builder.setTimeout(TIMEOUT_SECONDS).build();
  tx.sign(kp);
  // Encode the raw bytes ourselves. On Hermes (React Native) the library's own `toXDR('base64')` can
  // return a comma-separated byte list instead of base64, because a sliced Buffer comes back as a plain
  // Uint8Array there. Horizon rejects that as "Transaction Malformed".
  const xdr = toBase64(tx.toEnvelope().toXDR() as unknown as Uint8Array);
  const res = await horizon(net, '/transactions', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `tx=${encodeURIComponent(xdr)}`,
  });
  return { hash: res.hash, ledger: typeof res.ledger === 'number' ? res.ledger : null };
}

/** Allow this wallet to hold the cooperative's payment asset (a "trustline"). Signed on the device. */
export function addTrustline(net: Network, secret: string, asset: AssetRef): Promise<SubmitResult> {
  return buildSignSubmit(net, secret, [Operation.changeTrust({ asset: new Asset(asset.code, asset.issuer) })]);
}

export type PaymentRequest = { destination: string; asset: AssetRef | 'native'; amount: string; memo: string | null };

/** Pay exactly what the payment instruction says. Amount is a decimal string with up to 7 places. */
export function sendPayment(net: Network, secret: string, p: PaymentRequest): Promise<SubmitResult> {
  if (!isValidPublicKey(p.destination)) throw new WalletError('BAD_DESTINATION', 'The destination account is not valid.');
  if (!/^\d+(\.\d{1,7})?$/.test(p.amount) || Number(p.amount) <= 0) throw new WalletError('BAD_AMOUNT', 'The amount is not valid.');
  if (p.memo && new TextEncoder().encode(p.memo).length > 28) throw new WalletError('BAD_MEMO', 'The payment reference is too long.');
  const asset = p.asset === 'native' ? Asset.native() : new Asset(p.asset.code, p.asset.issuer);
  return buildSignSubmit(net, secret, [Operation.payment({ destination: p.destination, asset, amount: p.amount })], p.memo);
}
