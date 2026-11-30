// Thin client for the KoopTrust API. The server decides which cooperative and member a request is for
// from the session token; the app never sends those ids itself.
import { API_BASE_URL } from '../config';

export class ApiError extends Error {
  code: string; status: number;
  constructor(code: string, message: string, status: number) { super(message); this.code = code; this.status = status; }
}

let token: string | null = null;
let onUnauthorized: (() => void) | null = null;
export const setToken = (t: string | null) => { token = t; };
export const setUnauthorizedHandler = (fn: (() => void) | null) => { onUnauthorized = fn; };

export async function api<T = any>(path: string, opts: { method?: 'GET' | 'POST'; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const { method = 'GET', body, auth = true } = opts;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  let res: Response;
  try {
    res = await fetch(API_BASE_URL + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal as any });
  } catch {
    throw new ApiError('OFFLINE', "Can't reach Kooptrust right now. Check your connection and try again.", 0);
  } finally { clearTimeout(timer); }

  const data: any = await res.json().catch(() => ({}));
  // Only an invalid/expired session signs the phone out; a wrong PIN (also 401) must not.
  if (res.status === 401 && auth && token && data?.error?.code === 'UNAUTHENTICATED') onUnauthorized?.();
  if (!res.ok) throw new ApiError(data?.error?.code || 'ERROR', data?.error?.message || 'Something went wrong. Please try again.', res.status);
  return data as T;
}

// ---- response shapes used by the screens ---------------------------------------------------------------
export type Tenant = { id: string; code: string; name: string; shortName: string; country: string; currency: string; symbol: string; phonePrefix: string; mobileMoneyLabel: string; cryptoEnabled: boolean };
export type Loan = { id: string; product: string; principalMinor: number; instalmentMinor: number; nextDue: string | null; balanceMinor: number };
export type AnchorStatus = 'PENDING' | 'ANCHORED' | 'FAILED';
export type Tx = {
  id: string; receiptNo: string; type: string; typeLabel: string; amountMinor: number; currency: string; method: string; methodLabel: string;
  reference: string | null; recordedBy: string | null; postedAt: string; anchorStatus: AnchorStatus; anchoredAt: string | null; anchorUrl: string | null;
  settlementTxHash: string | null; settlementAsset: string | null; settlementAssetAmount: string | null; settlementUrl: string | null; reversesId: string | null;
};
export type Home = {
  tenant: Tenant;
  member: { id: string; memberNo: string; fullName: string; phone: string; status: string; savingsMinor: number; sharesMinor: number; loans: Loan[] };
  walletPublicKey: string | null;
  contribution: { planName: string; amountMinor: number; dueDay: number; month: string; paidMinor: number; status: 'PAID' | 'PARTIAL' | 'DUE' } | null;
  transactions: Tx[];
};
export type PaymentStatus = 'AWAITING_PAYMENT' | 'PENDING_CONFIRMATION' | 'CONFIRMED' | 'UNDERPAID' | 'OVERPAID' | 'LATE' | 'WRONG_ASSET' | 'EXPIRED' | 'FAILED' | 'LEDGER_EXCEPTION' | 'REFUND_DUE';
export type Payment = {
  id: string; purpose: 'CONTRIBUTION' | 'LOAN_REPAYMENT'; loanId: string | null; amountMinor: number; currency: string;
  assetCode: string; assetIssuer: string; assetAmount: string; rateMinorPerAsset: number; feeMinor: number;
  destination: string; memo: string; network: string; quoteId: string; quoteExpiresAt: string; rampSimulated: boolean;
  status: PaymentStatus; statusReason: string | null; isException: boolean; delayed: boolean;
  stellarTxHash: string | null; explorerUrl: string | null; receivedAmount: string | null; createdAt: string; ledger: Tx | null;
};
export type WalletInfo = {
  network: string; networkPassphrase: string; horizonUrl: string; asset: { code: string; issuer: string | null };
  publicKey: string | null; exists: boolean; trustsAsset: boolean; balances: Record<string, string>; explorerUrl: string | null; unavailable?: boolean;
};
export type VerifyResult = {
  status: 'VERIFIED' | 'MISMATCH' | 'PENDING' | 'ANCHOR_FAILED' | 'CHAIN_UNAVAILABLE' | 'NOT_FOUND';
  checks: { id: string; ok: boolean | null; label: string; detail: string }[];
  anchor: { stellarTxHash: string | null; explorerUrl: string | null; anchoredAt: string | null } | null;
};
