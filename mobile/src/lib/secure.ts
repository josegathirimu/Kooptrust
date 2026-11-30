// Everything sensitive on the phone goes through the OS keystore (Android Keystore / iOS Keychain):
// the session token and, most importantly, the wallet's secret key.
import * as Keychain from 'react-native-keychain';

const SESSION = 'kooptrust.session';
const walletService = (memberId: string) => `kooptrust.wallet.${memberId}`;

async function read(service: string): Promise<{ username: string; password: string } | null> {
  try {
    const r = await Keychain.getGenericPassword({ service });
    return r ? { username: r.username, password: r.password } : null;
  } catch { return null; }
}

export async function saveSession(phone: string, token: string) { await Keychain.setGenericPassword(phone, token, { service: SESSION }); }
export const loadSession = async () => { const r = await read(SESSION); return r ? { phone: r.username, token: r.password } : null; };
export async function clearSession() { await Keychain.resetGenericPassword({ service: SESSION }); }

/** The wallet secret is stored per member and is only readable while the device is unlocked. */
export async function saveWalletSecret(memberId: string, publicKey: string, secret: string) {
  await Keychain.setGenericPassword(publicKey, secret, { service: walletService(memberId), accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}
export const loadWallet = async (memberId: string) => { const r = await read(walletService(memberId)); return r ? { publicKey: r.username, secret: r.password } : null; };
export async function deleteWallet(memberId: string) { await Keychain.resetGenericPassword({ service: walletService(memberId) }); }
