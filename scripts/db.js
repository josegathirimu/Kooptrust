// Local development PostgreSQL, run from the PostgreSQL binaries already installed on this machine.
// Data lives in data/pg (git-ignored), port 5433, no password, reachable from this computer only.
//   npm run db:start | db:stop | db:status | db:reset
// For any other environment set DATABASE_URL instead and ignore this script.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { config } from '../src/config.js';

const PORT = '5433';
const dataDir = path.join(config.dataDir, 'pg');
const exe = process.platform === 'win32' ? '.exe' : '';

function findBin() {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  const roots = ['C:\\Program Files\\PostgreSQL', '/usr/lib/postgresql', '/opt/homebrew/opt/postgresql/bin', '/usr/local/pgsql/bin'];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    if (fs.existsSync(path.join(root, `pg_ctl${exe}`))) return root;
    const versions = fs.readdirSync(root).filter((v) => /^\d+/.test(v)).sort((a, b) => parseFloat(b) - parseFloat(a));
    for (const v of versions) if (fs.existsSync(path.join(root, v, 'bin', `pg_ctl${exe}`))) return path.join(root, v, 'bin');
  }
  return ''; // fall back to PATH
}
const BIN = findBin();
const bin = (name) => (BIN ? path.join(BIN, name + exe) : name);
const run = (name, args) => spawnSync(bin(name), args, { encoding: 'utf8' });
const ready = () => run('pg_isready', ['-h', '127.0.0.1', '-p', PORT]).status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function start() {
  if (ready()) return console.log(`PostgreSQL already running on 127.0.0.1:${PORT}`);
  if (!fs.existsSync(path.join(dataDir, 'PG_VERSION'))) {
    fs.mkdirSync(config.dataDir, { recursive: true });
    const r = run('initdb', ['-D', dataDir, '-U', 'kooptrust', '-A', 'trust', '-E', 'UTF8', '--locale=C']);
    if (r.status !== 0) throw new Error(`initdb failed. Is PostgreSQL installed? Set PG_BIN to its bin folder.\n${r.stderr || r.error?.message}`);
  }
  const log = fs.openSync(path.join(config.dataDir, 'pg.log'), 'a');
  spawn(bin('postgres'), ['-D', dataDir, '-p', PORT, '-c', 'listen_addresses=127.0.0.1'], { detached: true, stdio: ['ignore', log, log], windowsHide: true }).unref();
  for (let i = 0; i < 40 && !ready(); i++) await sleep(500);
  if (!ready()) throw new Error('PostgreSQL did not start. See data/pg.log');
  for (const name of ['kooptrust', 'kooptrust_test']) run('createdb', ['-h', '127.0.0.1', '-p', PORT, '-U', 'kooptrust', name]);
  console.log(`PostgreSQL started on 127.0.0.1:${PORT} (databases: kooptrust, kooptrust_test)`);
}

const stop = () => { const r = run('pg_ctl', ['-D', dataDir, '-m', 'fast', '-w', 'stop']); console.log(r.status === 0 ? 'PostgreSQL stopped.' : (r.stderr || 'Not running.').trim()); };

async function reset() {
  if (!ready()) await start();
  run('dropdb', ['-h', '127.0.0.1', '-p', PORT, '-U', 'kooptrust', '--if-exists', '--force', 'kooptrust']);
  run('createdb', ['-h', '127.0.0.1', '-p', PORT, '-U', 'kooptrust', 'kooptrust']);
  if (fs.existsSync(config.credentialsPath)) fs.rmSync(config.credentialsPath);
  console.log('Application database reset. It is re-seeded (with new sign-in details) on the next "npm start".');
}

const cmd = process.argv[2];
try {
  if (cmd === 'start') await start();
  else if (cmd === 'stop') stop();
  else if (cmd === 'reset') await reset();
  else console.log(ready() ? `running on 127.0.0.1:${PORT}` : 'not running');
} catch (err) { console.error(err.message); process.exit(1); }
