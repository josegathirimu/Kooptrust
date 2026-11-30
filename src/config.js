// Central configuration. The Stellar integration is TESTNET-ONLY in this phase (see SOW "Out of scope").
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

export const config = {
  root,
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 4100),
  host: process.env.HOST || '0.0.0.0',
  dataDir: process.env.KT_DATA_DIR || path.join(root, 'data'),
  // Local development database started by "npm run db:start". Set DATABASE_URL for any other server.
  databaseUrl: process.env.DATABASE_URL || 'postgres://kooptrust@127.0.0.1:5433/kooptrust',
  testDatabaseUrl: process.env.TEST_DATABASE_URL || 'postgres://kooptrust@127.0.0.1:5433/kooptrust_test',
  get keysPath() { return process.env.KT_KEYS_PATH || path.join(this.dataDir, 'testnet-accounts.json'); },
  get credentialsPath() { return path.join(this.dataDir, 'initial-credentials.txt'); },

  auth: {
    staffSessionHours: 12,
    memberSessionDays: 30,
    maxFailedAttempts: 5,
    lockMinutes: 15,
    inviteDays: 7,
  },

  stellar: {
    network: 'TESTNET',
    passphrase: TESTNET_PASSPHRASE,
    horizonUrl: process.env.HORIZON_URL || 'https://horizon-testnet.stellar.org',
    friendbotUrl: process.env.FRIENDBOT_URL || 'https://friendbot.stellar.org',
    explorerTx: (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`,
    explorerAccount: (id) => `https://stellar.expert/explorer/testnet/account/${id}`,
    anchorDataKey: 'kooptrust.anchor.v1',
    txTimeoutSeconds: 60,
  },

  // Test asset issued by the platform's testnet issuer account. It has no value.
  asset: { code: 'KTUSD' },

  // MOCK ramp provider. Rates and fees are per-cooperative settings; no live fiat provider is integrated.
  ramp: { provider: 'MOCK-RAMP (simulated)', quoteTtlSeconds: Number(process.env.KT_QUOTE_TTL || 600) },

  jobs: {
    paymentPollMs: Number(process.env.KT_PAYMENT_POLL_MS || 5000),
    anchorIntervalMs: Number(process.env.KT_ANCHOR_INTERVAL_MS || 20000),
    anchorBatchMax: 64,
  },
};

// Hard guard: this phase must never talk to the public (mainnet) network.
export function assertTestnet(passphrase = config.stellar.passphrase, horizonUrl = config.stellar.horizonUrl) {
  if (passphrase !== TESTNET_PASSPHRASE || !/testnet|localhost|127\.0\.0\.1/.test(horizonUrl)) {
    throw new Error('KoopTrust Stellar integration is testnet-only in this phase: refusing a non-testnet network.');
  }
}
