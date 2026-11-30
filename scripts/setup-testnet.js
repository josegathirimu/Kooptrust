// npm run setup - prepares the Stellar TESTNET accounts and test asset used by the demo.
import { ensureTestnetSetup } from '../src/stellar/setup.js';
import { config } from '../src/config.js';

const keys = await ensureTestnetSetup({ log: (m) => console.log(' -', m) });
console.log('\nStellar TESTNET accounts (public keys only):');
for (const role of ['issuer', 'treasury', 'anchor', 'demoWallet']) {
  console.log(`  ${role.padEnd(11)} ${keys[role].publicKey}`);
  console.log(`              ${config.stellar.explorerAccount(keys[role].publicKey)}`);
}
console.log(`\nTest asset: ${config.asset.code} issued by the issuer account above. TESTNET ONLY - it has no value.`);
console.log(`Secrets are stored in ${config.keysPath} (git-ignored).`);
