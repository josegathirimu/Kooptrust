// Stellar TESTNET setup: platform accounts (test-asset issuer, anchor) and one treasury account per
// cooperative. Secrets are written to data/testnet-accounts.json (git-ignored) - never to source or logs.
// Member wallets are NOT created here: they live on members' phones.
import fs from 'node:fs';
import path from 'node:path';
import * as Stellar from '@stellar/stellar-sdk';
import { config } from '../config.js';
import { StellarGateway, loadKeys } from './gateway.js';

const save = (keys) => {
  fs.mkdirSync(path.dirname(config.keysPath), { recursive: true });
  fs.writeFileSync(config.keysPath, JSON.stringify(keys, null, 2));
};
const newKey = (role) => { const kp = Stellar.Keypair.random(); return { publicKey: kp.publicKey(), secret: kp.secret(), role }; };

export async function ensurePlatformAccounts({ log = () => {} } = {}) {
  let keys = loadKeys() || { network: 'TESTNET', createdAt: new Date().toISOString(), warning: 'TESTNET KEYS ONLY. Never reuse on the public network.' };
  keys.treasuries ||= {};
  if (!keys.issuer) keys.issuer = newKey(`Issues the ${config.asset.code} test asset (no value)`);
  if (!keys.anchor) keys.anchor = newKey('Submits audit-anchor transactions');
  delete keys.demoWallet; delete keys.treasury; // retired: member keys never live on the server
  save(keys);
  if (!keys.platformReady) {
    const gw = new StellarGateway({ keys });
    for (const role of ['issuer', 'anchor']) { log(`Funding ${role} account with Friendbot...`); await gw.friendbot(keys[role].publicKey); }
    keys.platformReady = true;
    save(keys);
  }
  return keys;
}

/** Give every cooperative its own receiving (treasury) account with a trustline to the test asset. */
export async function ensureTenantTreasuries(db, keys, { log = () => {} } = {}) {
  const gw = new StellarGateway({ keys });
  for (const t of await db.all('SELECT id, code, treasury_public_key FROM tenants ORDER BY code')) {
    let k = keys.treasuries[t.code];
    if (!k?.ready) {
      if (!k) { k = keys.treasuries[t.code] = newKey(`Treasury (receiving) account for ${t.code}`); save(keys); }
      log(`Creating treasury account for ${t.code}...`);
      await gw.friendbot(k.publicKey);
      const bal = await gw.balances(k.publicKey);
      if (!bal.trustsAsset) await gw.trustAsset(k.secret);
      k.ready = true;
      save(keys);
    }
    if (t.treasury_public_key !== k.publicKey) await db.run('UPDATE tenants SET treasury_public_key = $1, payments_cursor = NULL WHERE id = $2', [k.publicKey, t.id]);
  }
  return keys;
}
