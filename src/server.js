// npm start - KoopTrust API + admin web. Stellar integration runs on TESTNET in this phase.
import http from 'node:http';
import { config, assertTestnet } from './config.js';
import { openDb } from './db.js';
import { seed } from './seed.js';
import { StellarGateway, loadKeys } from './stellar/gateway.js';
import { ensurePlatformAccounts, ensureTenantTreasuries } from './stellar/setup.js';
import { createApp } from './app.js';
import { pollOnce, initCursors } from './payments/watcher.js';
import { anchorOutstanding } from './audit/anchor-service.js';

assertTestnet();

let db;
try {
  db = await openDb();
} catch (err) {
  console.error(`Could not connect to PostgreSQL (${config.databaseUrl.replace(/:[^:@/]+@/, ':***@')}): ${err.message}`);
  console.error('Start the local development database with "npm run db:start", or set DATABASE_URL.');
  process.exit(1);
}

const seeded = await seed(db);
if (!seeded.alreadySeeded) console.log(`[seed] First run: created 2 cooperatives. Sign-in details were written to ${config.credentialsPath}`);

let keys = loadKeys();
try {
  keys = await ensurePlatformAccounts({ log: (m) => console.log('[stellar]', m) });
  keys = await ensureTenantTreasuries(db, keys, { log: (m) => console.log('[stellar]', m) });
} catch (err) {
  console.error(`[stellar] Could not prepare testnet accounts: ${err.message}`);
  console.error('[stellar] The API will start; anchoring and payments resume once testnet is reachable (restart to retry).');
}

const gateway = new StellarGateway({ keys });
const app = createApp({ db, gateway });

// Background jobs. Each guards against overlapping runs; failures are logged and retried on the next tick.
function every(ms, name, fn) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await fn(); } catch (err) { console.error(`[${name}]`, err.message); } finally { busy = false; }
  };
  setInterval(tick, ms).unref?.();
  return tick;
}

if (gateway.ready) {
  try { await initCursors(db, gateway); } catch (err) { console.error('[watcher] init:', err.message); }
  every(config.jobs.paymentPollMs, 'payment-watcher', () => pollOnce(db, gateway));
  every(config.jobs.anchorIntervalMs, 'anchor-service', () => anchorOutstanding(db, gateway))();
}

const server = http.createServer(app.handler).listen(config.port, config.host, () => {
  console.log(`\nKoopTrust is running:  http://localhost:${config.port}   (admin web + API for the mobile app)`);
  console.log(`Stellar network: ${config.stellar.network}. On/off-ramp provider: ${config.ramp.provider}.\n`);
});

const shutdown = () => { server.close(() => db.close().finally(() => process.exit(0))); setTimeout(() => process.exit(0), 3000).unref(); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
