// PostgreSQL - the application database and system of record.
// All personal and sensitive cooperative data lives here and NEVER goes on-chain.
// Every tenant-owned table carries tenant_id and every query is scoped by it.
import pg from 'pg';
import { config } from './config.js';

// bigint -> JS number (amounts are minor units / stroops, far below 2^53); timestamps -> ISO-8601 strings.
const iso = (v) => new Date(`${v.replace(' ', 'T').replace(/\+00(:00)?$/, '')}Z`).toISOString();
pg.types.setTypeParser(20, Number);
pg.types.setTypeParser(1184, iso);
pg.types.setTypeParser(1082, (v) => v);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL, short_name text NOT NULL,
  country text NOT NULL, currency text NOT NULL, currency_symbol text NOT NULL, locale text NOT NULL, phone_prefix text NOT NULL,
  mobile_money_label text NOT NULL, crypto_enabled boolean NOT NULL DEFAULT true,
  ramp_rate_minor_per_asset bigint NOT NULL, ramp_fee_minor bigint NOT NULL,
  treasury_public_key text, payments_cursor text, receipt_seq bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'ACTIVE', created_at timestamptz NOT NULL DEFAULT now()
);
-- Identity is separate from membership: User -> Membership -> Cooperative.
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY, full_name text NOT NULL, phone text UNIQUE, email text UNIQUE,
  password_hash text, pin_hash text, failed_attempts int NOT NULL DEFAULT 0, locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS members (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), member_no text NOT NULL,
  full_name text NOT NULL, phone text NOT NULL, status text NOT NULL DEFAULT 'INVITED', joined_at date NOT NULL,
  wallet_public_key text, wallet_registered_at timestamptz,
  UNIQUE (tenant_id, member_no), UNIQUE (tenant_id, phone)
);
CREATE TABLE IF NOT EXISTS memberships (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), tenant_id uuid NOT NULL REFERENCES tenants(id),
  role text NOT NULL, member_id uuid REFERENCES members(id), status text NOT NULL DEFAULT 'ACTIVE',
  UNIQUE (user_id, tenant_id, role)
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), membership_id uuid NOT NULL REFERENCES memberships(id),
  device text, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, revoked_at timestamptz
);
CREATE TABLE IF NOT EXISTS invitations (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), member_id uuid NOT NULL REFERENCES members(id),
  code_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, used_at timestamptz,
  created_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS contribution_plans (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), name text NOT NULL,
  amount_minor bigint NOT NULL, due_day int NOT NULL, UNIQUE (tenant_id, name)
);
CREATE TABLE IF NOT EXISTS loans (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), member_id uuid NOT NULL REFERENCES members(id),
  product text NOT NULL, principal_minor bigint NOT NULL, instalment_minor bigint NOT NULL, next_due date, status text NOT NULL
);
-- Posted financial transactions are immutable business facts; corrections are new linked rows.
CREATE TABLE IF NOT EXISTS ledger_transactions (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), receipt_no text NOT NULL UNIQUE,
  type text NOT NULL, member_id uuid REFERENCES members(id), loan_id uuid REFERENCES loans(id),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0), currency text NOT NULL, method text NOT NULL,
  reference text, recorded_by text, recorded_by_user uuid REFERENCES users(id), posted_at timestamptz NOT NULL,
  idempotency_key text NOT NULL, payment_intent_id uuid UNIQUE,
  reverses_id uuid UNIQUE REFERENCES ledger_transactions(id),
  settlement_network text, settlement_tx_hash text, settlement_asset text, settlement_asset_amount text,
  salt text NOT NULL,
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_ltx_tenant_posted ON ledger_transactions(tenant_id, posted_at DESC);
CREATE INDEX IF NOT EXISTS idx_ltx_member ON ledger_transactions(member_id, posted_at DESC);
CREATE TABLE IF NOT EXISTS journal_lines (
  id bigserial PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), tx_id uuid NOT NULL REFERENCES ledger_transactions(id),
  line_no int NOT NULL, account_code text NOT NULL, member_id uuid, loan_id uuid,
  debit_minor bigint NOT NULL DEFAULT 0, credit_minor bigint NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_lines_tx ON journal_lines(tx_id);
CREATE INDEX IF NOT EXISTS idx_lines_member ON journal_lines(member_id, account_code);

-- One audit event (cryptographic commitment) per posted ledger transaction.
CREATE TABLE IF NOT EXISTS anchor_batches (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), merkle_root text NOT NULL, leaf_count int NOT NULL,
  status text NOT NULL, network text NOT NULL, stellar_tx_hash text, stellar_ledger bigint,
  attempts int NOT NULL DEFAULT 0, last_error text, last_error_definitive boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL, submitted_at timestamptz, anchored_at timestamptz
);
CREATE TABLE IF NOT EXISTS audit_events (
  tx_id uuid PRIMARY KEY REFERENCES ledger_transactions(id), tenant_id uuid NOT NULL REFERENCES tenants(id),
  schema_version text NOT NULL, event_hash text NOT NULL,
  anchor_status text NOT NULL DEFAULT 'PENDING',
  batch_id uuid REFERENCES anchor_batches(id), leaf_index int, proof_json text, created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_unbatched ON audit_events(tenant_id) WHERE batch_id IS NULL;

-- Payment state machine is kept separate from ledger posting and from anchoring.
CREATE TABLE IF NOT EXISTS payment_intents (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), member_id uuid NOT NULL REFERENCES members(id),
  purpose text NOT NULL, loan_id uuid REFERENCES loans(id), amount_minor bigint NOT NULL, currency text NOT NULL,
  asset_code text NOT NULL, asset_issuer text NOT NULL, asset_amount_stroops bigint NOT NULL,
  rate_minor_per_asset bigint NOT NULL, fee_minor bigint NOT NULL,
  destination text NOT NULL, memo text NOT NULL UNIQUE, network text NOT NULL,
  quote_id text NOT NULL, quote_expires_at timestamptz NOT NULL,
  status text NOT NULL, status_reason text,
  stellar_tx_hash text, received_stroops bigint, payer_account text,
  ledger_tx_id uuid REFERENCES ledger_transactions(id),
  resolution text, resolved_by text, resolved_reason text,
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_intents_tenant ON payment_intents(tenant_id, created_at DESC);
-- Duplicate-event protection: each on-chain payment operation can be processed exactly once.
CREATE TABLE IF NOT EXISTS payment_events (
  source_event_id text PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), intent_id uuid, tx_hash text NOT NULL, memo text,
  asset text, amount_stroops bigint, payer text, outcome text NOT NULL, detail text,
  occurred_at timestamptz, processed_at timestamptz NOT NULL
);
-- Every delivery attempt, including ignored duplicates.
CREATE TABLE IF NOT EXISTS payment_event_deliveries (
  id bigserial PRIMARY KEY, tenant_id uuid NOT NULL, source_event_id text NOT NULL, channel text NOT NULL,
  result text NOT NULL, detail text, at timestamptz NOT NULL
);
-- MOCK on/off-ramp orders. No live fiat provider is integrated in this phase.
CREATE TABLE IF NOT EXISTS ramp_orders (
  id text PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenants(id), kind text NOT NULL, provider text NOT NULL,
  simulated boolean NOT NULL DEFAULT true, intent_id uuid, member_id uuid, fiat_minor bigint NOT NULL, currency text NOT NULL,
  asset_code text NOT NULL, asset_stroops bigint NOT NULL, rate_minor_per_asset bigint NOT NULL,
  fee_minor bigint NOT NULL, status text NOT NULL, stellar_tx_hash text, note text, created_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS activity_log (
  id bigserial PRIMARY KEY, tenant_id uuid, at timestamptz NOT NULL DEFAULT now(), actor_user uuid, actor text NOT NULL,
  action text NOT NULL, entity text, entity_id text, detail text
);
CREATE INDEX IF NOT EXISTS idx_activity_tenant ON activity_log(tenant_id, id DESC);
`;

export class Db {
  constructor(pool, client = null, depth = 0) { this.pool = pool; this.client = client; this.depth = depth; }

  async all(sql, params = []) { return (await (this.client || this.pool).query(sql, params)).rows; }
  async one(sql, params = []) { return (await this.all(sql, params))[0] ?? null; }
  async run(sql, params = []) { return (await (this.client || this.pool).query(sql, params)).rowCount; }

  /** Run fn inside a transaction. Nested calls use savepoints, so an inner failure rolls back only itself. */
  async tx(fn) {
    if (!this.client) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(new Db(this.pool, client, 1));
        await client.query('COMMIT');
        return out;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally { client.release(); }
    }
    const name = `sp_${this.depth}`;
    await this.client.query(`SAVEPOINT ${name}`);
    try {
      const out = await fn(new Db(this.pool, this.client, this.depth + 1));
      await this.client.query(`RELEASE SAVEPOINT ${name}`);
      return out;
    } catch (err) {
      await this.client.query(`ROLLBACK TO SAVEPOINT ${name}`);
      throw err;
    }
  }

  async close() { await this.pool.end(); }
}

/** Open a pool. `schema` isolates a set of tables (used by the automated tests). */
export async function openDb({ url = config.databaseUrl, schema = null } = {}) {
  const options = `-c timezone=UTC${schema ? ` -c search_path=${schema}` : ''}`;
  const pool = new pg.Pool({ connectionString: url, options, max: 10 });
  pool.on('error', (err) => console.error('[db]', err.message));
  const db = new Db(pool);
  if (schema) await db.run(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
  await db.run(SCHEMA);
  return db;
}

export const isUniqueViolation = (err) => err?.code === '23505';

export async function logActivity(db, { tenantId = null, userId = null, actor, action, entity = null, entityId = null, detail = null }) {
  await db.run('INSERT INTO activity_log(tenant_id, actor_user, actor, action, entity, entity_id, detail) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [tenantId, userId, actor, action, entity, entityId == null ? null : String(entityId), detail == null ? null : (typeof detail === 'string' ? detail : JSON.stringify(detail))]);
}
