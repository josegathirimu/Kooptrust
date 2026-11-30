# Architecture notes

## 1. Shape of the system

```
 Member mobile app (React Native)      Cooperative admin web        Public verify page
   key on the phone, signs txs            staff, role-based             no sign-in
            |                                   |                           |
            +------------------ HTTPS / JSON API (v1) ----------------------+
                                       src/app.js
                 sign-in, sessions, roles, tenant scope (src/auth)
                                           |
        +----------------------------------+-----------------------------+
        |                                                                |
  Ledger (double entry)                                         Payment service
  src/ledger                                                    src/payments
        | every posting creates an audit event                        | confirmed payment -> one posting
        v                                                                v
  Audit / anchoring service  (src/audit: hash, Merkle, anchor, verify)   Ledger
        |                                                                |
        +----------------------+-----------------------------------------+
                               v
                     Blockchain Gateway  (src/stellar/gateway.js)  <---- phone submits signed
                               |                                         payments to Horizon directly
                        Stellar TESTNET
                               ^
                        PostgreSQL (system of record; all personal data stays here)
```

Two server modules use Stellar and they are deliberately separate (build specification 17.2):

- **Audit/anchoring service** anchors a hash for *every* posted ledger transaction, whatever the payment method. A cash or mobile-money deposit is off-chain settlement with an on-chain audit anchor; it is never described as a Stellar payment.
- **Payment service** handles only payments that really settle on Stellar.

Only `src/stellar/gateway.js` imports the Stellar SDK on the server. Tests swap in `fake-gateway.js`; ledger work continues if Stellar is unreachable.

## 2. Tenancy, identity and access

- **Tenant = cooperative.** Country, currency, symbol, phone prefix, mobile-money label, mock ramp rate/fee, Stellar treasury account, receipt sequence and payment cursor are columns on `tenants`. Nothing about a specific cooperative is in code.
- Every tenant-owned table has `tenant_id`. Every query is scoped by the tenant taken from the session. Member routes are additionally scoped by the member id from the session. Tests prove a Kenyan admin cannot read, verify, reverse or post against a Nigerian cooperative's records, and that one member cannot see another's.
- **Identity is separate from membership:** `users` → `memberships(role, tenant, member)` → `tenants`. One person can hold roles in several cooperatives and switch between them.
- **Staff** sign in with email and password; **members** with phone and a 6-digit PIN, after accepting a one-time invitation code issued by staff. Secrets are scrypt-hashed. Tokens and invitation codes are stored as SHA-256 hashes. Five failures lock the account for 15 minutes; sign-in endpoints are rate-limited.
- **Roles and permissions** (`src/auth/security.js`): Cooperative Admin (all), Treasurer (read, reverse, resolve payment exceptions, anchor), Teller (members, teller postings), Auditor (read-only), Member (own data only). Each route names the permission it needs; the admin web hides what a role cannot use, but the server is what enforces it.
- Staff-assisted postings record the acting user (`recorded_by_user`) and a label. Sensitive actions go to `activity_log`.

## 3. The ledger is the system of record

- PostgreSQL. Amounts are integer minor units; asset amounts are integer stroops.
- Balances are always derived from journal lines; nothing stores a running total.
- Posting is idempotent on `(tenant_id, idempotency_key)`; a race between two identical requests is resolved by the unique constraint and the loser returns the winner's posting.
- Posting locks the tenant row (receipt numbering) and the member row (balance checks), so concurrent withdrawals cannot overdraw.
- Nothing is deleted. A correction is a new `REVERSAL` entry linked to the original; it gets its own audit event. An entry can be reversed once.

## 4. Deliverable 1: proof format and verification

### Proof format `kooptrust.audit-event/v1`

1. Build the canonical event from the posted transaction and its journal lines (`src/audit/canonical.js`): schema version, tenant id, transaction id, receipt number, type, amount, currency, method, reference, recorder label, posting time, reversal link, settlement reference (for Stellar payments), journal lines, and a random 128-bit salt.
2. Serialise as canonical JSON: keys sorted, no whitespace, UTF-8.
3. `event_hash = SHA-256(canonical JSON)`.
4. A cooperative's pending event hashes are grouped into a Merkle tree (`src/audit/merkle.js`): `leaf = SHA-256(0x00 || event_hash)`, `node = SHA-256(0x01 || left || right)`, an unpaired node is promoted. Each event stores its inclusion proof. Batches never mix cooperatives.
5. One Stellar testnet transaction from the anchor account carries **MemoHash = Merkle root** plus a `manageData` entry (`kooptrust.anchor.v1`) with the same 32 bytes.
6. The batch stores the Stellar transaction hash, ledger number, network, attempts and timestamps.

### Privacy

Only the 32-byte root goes on-chain. The canonical event stays in PostgreSQL. Member and loan references inside it are opaque UUIDs, and the salt prevents guessing a record from its hash. Automated tests and the live run assert that on-chain data and the proof pack contain no names, phone numbers, member numbers or ids.

### Verification routine (`src/audit/verify.js`)

| Check | What it does | Fails when |
|---|---|---|
| SOURCE | Re-hashes the record as it is in the database now and compares with the hash committed at posting | any hashed field or journal line was changed |
| PROOF | Walks the Merkle proof from the **re-computed** hash to the batch root | the record or its proof was changed |
| CHAIN | Reads the anchoring transaction from Stellar and compares its memo with that root | the root is not what was anchored, or the transaction does not exist |

Because PROOF starts from the re-computed hash and CHAIN reads the root from the public network, someone who edits the record *and* the stored hash is still caught. Results: `VERIFIED`, `MISMATCH`, `PENDING`, `ANCHOR_FAILED`, `CHAIN_UNAVAILABLE`, `NOT_FOUND`. The same routine serves staff (with hashes), members (their own receipts) and the public page (no member data). The proof pack lets an auditor repeat the check with nothing but SHA-256 and a Horizon lookup; `scripts/e2e-testnet.js` does exactly that.

### Anchoring state machine

`PENDING → ANCHORED`, or `FAILED → retry → ANCHORED`, independent of ledger posting. The Stellar transaction hash is saved before submission; a retry first asks Horizon whether that transaction landed and adopts it instead of anchoring the root twice. Submissions are serialised because they share one account sequence. A job runs every 20 seconds; a Treasurer can also trigger it.

## 5. Deliverable 2: payment flow

```
AWAITING_PAYMENT → PENDING_CONFIRMATION → CONFIRMED → (ledger posted) → (anchored)
        |                   |
        +→ EXPIRED          +→ UNDERPAID · OVERPAID · LATE · WRONG_ASSET · FAILED · LEDGER_EXCEPTION → REFUND_DUE
```

Payment state, ledger posting and audit anchoring are three separate states. "Submitted to Stellar" is never treated as "settled".

1. **Instructions.** The member asks for a quote. The server stores asset code and issuer, exact asset amount, the cooperative's treasury destination, a unique memo reference (`KT-XXXXXXXXXX`, no personal data), rate, fee and expiry.
2. **Approval and signing on the phone.** The app shows the amount, fee, rate and expiry; the member confirms with their PIN; `mobile/src/lib/stellar.ts` builds, signs and submits the payment to Horizon, then reports the transaction hash.
3. **Confirmation handling.** `watcher.js` polls Horizon for payments into each cooperative's treasury from a stored cursor. A member paying from another wallet can supply a transaction hash; it goes through the same path.
4. **Validation** (`processor.js`): destination, asset code **and issuer**, amount, memo reference, on-chain time against quote expiry, transaction success.
5. **Mapping to the ledger.** A valid payment posts exactly one entry (`CONTRIBUTION` or `LOAN_REPAYMENT`, method `STELLAR_TESTNET`) that stores network, transaction hash, asset and asset amount. The intent stores the ledger entry id.

### Duplicate-event protection

- Each on-chain operation id is claimed with `INSERT … ON CONFLICT DO NOTHING` on `payment_events` inside the processing transaction. Repeats from polling, manual checks or redelivery are logged as `DUPLICATE_IGNORED`. A test fires the same first-time event five times concurrently: one posting, four ignored.
- The payment intent row is locked while an event is processed, and ledger posting uses idempotency key `payment-intent:<id>` plus a UNIQUE `payment_intent_id`.
- A second on-chain payment with an already-used reference is recorded as `DUPLICATE_PAYMENT` and not credited.

### Failure states

| Situation | Result |
|---|---|
| Less or more than the quoted amount | `UNDERPAID` / `OVERPAID`, not credited; a Treasurer credits the value received or marks it for refund, with a required reason |
| Paid after quote expiry | `LATE`, not credited |
| No payment before expiry | `EXPIRED`; member can get a new quote |
| Paid in time but detected late | honoured: validation uses on-chain time, not detection time |
| Wrong asset or counterfeit issuer | `WRONG_ASSET`, not credited |
| No or unknown reference, or paid to another cooperative's treasury | event recorded as `UNMATCHED`, nothing credited |
| Malformed / unknown / unrelated transaction hash | rejected: `INVALID_REFERENCE`, `REFERENCE_NOT_FOUND`, `REFERENCE_MISMATCH` |
| Network rejects the phone's submission | `FAILED`; member can retry with a new quote |
| Confirmed on-chain but the ledger refuses (for example loan already cleared) | `LEDGER_EXCEPTION`, evidence kept for staff |
| Confirmation pending over 60 seconds | shown as *Delayed*; the watcher keeps checking |

### Wallets and ramps

- **Member wallets are non-custodial.** The key pair is generated on the phone and kept in the OS keystore; the server stores the public key. On testnet the server asks Friendbot to activate the account, and the phone signs the trustline.
- **Server-side keys** are limited to platform accounts (anchor, test-asset issuer) and each cooperative's treasury, loaded from a key file behind `loadKeys()`. That function is the seam for a KMS or custody provider later.
- **On-ramp and off-ramp** (`src/payments/ramp-mock.js`) implement the provider interface as a labelled simulation at a per-cooperative rate. Off-ramp records where a provider would convert received asset to local currency; on-ramp simulates the mobile-money leg and issues test asset to the member's wallet. Every order is stored with `simulated = true` and shown with a SIMULATED chip.

## 6. Design alignment

Both clients follow the Kooptrust visual system (batch 1): palette, Bricolage Grotesque and Manrope, tabular figures, full amounts, the three-state verified-record seal, status chips, receipts, progress tracker and passbook balance card. Screens built this sprint: mobile G-01, G-02, G-05, M-01, M-02, M-08, M-12, M-14 to M-19 and a wallet screen; admin G-02 (web), A-01, A-02/A-03 (basic), A-14/A-15, A-26/A-27, A-28, A-33, A-34, A-52; public G-07.

## 7. Technology

| Layer | Choice |
|---|---|
| Mobile | Bare React Native 0.88 (TypeScript), React Navigation, react-native-keychain, `@stellar/stellar-base` |
| API | Node.js 24, `node:http`, `pg`, `@stellar/stellar-sdk`; modular monolith (auth, ledger, audit, payments, stellar) |
| Database | PostgreSQL |
| Admin web | Static HTML/CSS/JS served by the API (no build step) |
| Tests | `node:test` against PostgreSQL with a fake Stellar gateway; live testnet end-to-end script |

The master specification suggests NestJS and Next.js. The module boundaries here are the same ones those frameworks would hold, so moving the HTTP layer or the admin web onto them does not touch the ledger, audit or payment logic.
