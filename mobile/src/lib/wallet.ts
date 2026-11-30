// Wallet setup on this phone. Three steps, each safe to repeat:
//   1. create a key pair on the device and store the secret in the OS keystore; tell the server the PUBLIC key
//   2. activate the account on the network (testnet: the server asks Friendbot to fund it with test XLM)
//   3. sign a trustline on the device so the wallet can hold the payment asset
import { api, type WalletInfo } from './api';
import { deleteWallet, loadWallet, saveWalletSecret } from './secure';
import { addTrustline, createKeypair, publicKeyFromSecret, sendPayment, WalletError, type Network, type SubmitResult } from './stellar';

export type WalletState = {
  info: WalletInfo;
  /** true when this phone holds the secret key that matches the wallet registered for the member */
  hasKey: boolean;
  /** a wallet is registered for the member, but its key is not on this phone (new or reset phone) */
  keyMissing: boolean;
  ready: boolean;
};

const net = (info: WalletInfo): Network => ({ horizonUrl: info.horizonUrl, networkPassphrase: info.networkPassphrase });

export async function getWalletState(memberId: string): Promise<WalletState> {
  const [info, local] = await Promise.all([api<WalletInfo>('/member/wallet'), loadWallet(memberId)]);
  const hasKey = !!local && !!info.publicKey && local.publicKey === info.publicKey;
  return { info, hasKey, keyMissing: !!info.publicKey && !hasKey, ready: hasKey && info.exists && info.trustsAsset };
}

export type SetupStep = 'key' | 'activate' | 'trust';

/** Runs whatever setup steps are still missing. `onStep` reports progress for the UI. */
export async function setUpWallet(memberId: string, onStep: (step: SetupStep) => void): Promise<WalletState> {
  let state = await getWalletState(memberId);
  if (state.keyMissing) throw new WalletError('KEY_MISSING', 'A wallet is already registered, but its key is not on this phone. Restore it with your recovery key or replace it.');

  if (!state.hasKey) {
    onStep('key');
    const kp = createKeypair();
    await saveWalletSecret(memberId, kp.publicKey, kp.secret);       // store first, then register
    await api('/member/wallet', { method: 'POST', body: { publicKey: kp.publicKey } });
    state = await getWalletState(memberId);
  }
  if (!state.info.exists) {
    onStep('activate');
    await api('/member/wallet/activate', { method: 'POST' });
    state = await getWalletState(memberId);
  }
  if (!state.info.trustsAsset) {
    onStep('trust');
    const local = await loadWallet(memberId);
    if (!local || !state.info.asset.issuer) throw new WalletError('NOT_READY', 'Wallet setup could not finish. Try again.');
    await addTrustline(net(state.info), local.secret, { code: state.info.asset.code, issuer: state.info.asset.issuer });
    state = await getWalletState(memberId);
  }
  return state;
}

/** Put an existing wallet on this phone using its recovery key (the secret seed). */
export async function restoreWallet(memberId: string, secret: string, expectedPublicKey: string | null): Promise<void> {
  const publicKey = publicKeyFromSecret(secret);
  if (expectedPublicKey && publicKey !== expectedPublicKey) throw new WalletError('WRONG_KEY', 'That recovery key belongs to a different wallet.');
  await saveWalletSecret(memberId, publicKey, secret.trim());
  if (!expectedPublicKey) await api('/member/wallet', { method: 'POST', body: { publicKey } });
}

/** Forget the old wallet on the server and this phone, so setup can create a new one. */
export async function replaceWallet(memberId: string): Promise<void> {
  await deleteWallet(memberId);
  const kp = createKeypair();
  await saveWalletSecret(memberId, kp.publicKey, kp.secret);
  await api('/member/wallet', { method: 'POST', body: { publicKey: kp.publicKey } });
}

export async function revealRecoveryKey(memberId: string): Promise<string> {
  const local = await loadWallet(memberId);
  if (!local) throw new WalletError('KEY_MISSING', 'The wallet key is not on this phone.');
  return local.secret;
}

/** Sign and submit a payment for a KoopTrust payment instruction, on this device. */
export async function payInstruction(memberId: string, info: WalletInfo, p: { destination: string; assetCode: string; assetIssuer: string; assetAmount: string; memo: string }): Promise<SubmitResult> {
  const local = await loadWallet(memberId);
  if (!local) throw new WalletError('KEY_MISSING', 'The wallet key is not on this phone.');
  return sendPayment(net(info), local.secret, { destination: p.destination, asset: { code: p.assetCode, issuer: p.assetIssuer }, amount: p.assetAmount, memo: p.memo });
}
