# KoopTrust

Cooperative operating platform: members, ledger, payments and an on-chain audit trail on Stellar.

This repository holds the work for the Instawards Statement of Work (30-day sprint):

| SOW deliverable | What is built | Where |
|---|---|---|
| **1. Anchoring and verification** | Every posted ledger transaction is hashed (versioned canonical event), batched into a Merkle tree per cooperative, and the 32-byte root is anchored on Stellar testnet. The transaction reference is stored. A verification routine detects any change to the source record. Personal data stays off-chain. | API `src/audit/`, admin web *On-chain audit* and *Journal*, mobile *Receipt → Verify*, public *Verify a receipt* |
| **2. Test-asset payment flow** | A member pays a contribution or loan repayment from the **mobile app** with a Stellar testnet asset. Payment instructions, status tracking, testnet confirmation handling, mapping to exactly one ledger entry, duplicate-event protection and explicit failure states. | Mobile app `mobile/`, API `src/payments/`, admin web *Payments log* |
| **3. Evidence and handover** | **Reviewer index: [docs/SUBMISSION.md](docs/SUBMISSION.md)**. Setup guide (this file), [demo script](docs/DEMO-SCRIPT.md), [architecture](docs/ARCHITECTURE.md), [test results](docs/TEST-RESULTS.md), [live testnet evidence](docs/EVIDENCE.md) and [app run](docs/EVIDENCE-APP-RUN.md), [SOW cross-check](docs/SOW-COMPLIANCE.md), [limitations and next phase](docs/LIMITATIONS.md) | `docs/` |

> **Stellar testnet.** The SOW limits this phase to testnet: no mainnet, no real money, no live fiat provider.
> The on/off-ramp is a labelled simulation behind a provider interface. Everything else (ledger, sign-in,
> roles, tenant isolation, non-custodial wallet, reconciliation) is built as the real product.

## What is in the repository

```
src/        API server (Node.js, PostgreSQL)           ledger, audit anchoring, payments, auth
public/     Cooperative admin web (staff)              served by the API at http://localhost:4100
mobile/     Member mobile app (bare React Native)      Android now; iOS from the same code
scripts/    local database, live testnet end-to-end run
test/       automated tests (47)
docs/       architecture, evidence, test results, limitations
```

Three surfaces, one API:

- **Member mobile app**: invitation and PIN sign-in, balances from the ledger, pay a contribution or repay a loan, a wallet whose key is created and kept **on the phone**, receipts with a verified-record seal.
- **Cooperative admin web**: staff sign in with email and password; what they can see and do depends on their role (Cooperative Admin, Treasurer, Teller, Auditor).
- **Public verify page**: anyone can check a receipt number against its on-chain proof. No member data is shown.

Each cooperative is a tenant with its own country, currency, mobile-money label, rates and Stellar treasury
account. The first start creates two: **Umoja Savings SACCO** (Kenya, KSh) and **Unity Savings Cooperative** (Nigeria, ₦).

## Run the server

Requirements: Node.js 24+, PostgreSQL 15+ installed (binaries only; no password needed), internet access to Stellar testnet.

```bash
npm install
npm run db:start      # starts a local development PostgreSQL in data/pg on port 5433
npm start             # http://localhost:4100
```

To use an existing PostgreSQL server instead, set `DATABASE_URL` and skip `db:start`.

On first start the server creates the schema, the two cooperatives, the Stellar testnet accounts, and writes
random staff passwords and member invitation codes to **`data/initial-credentials.txt`** (git-ignored).
Open that file to sign in.

| Command | What it does |
|---|---|
| `npm test` | 47 automated tests against PostgreSQL (no network): hashing, tamper detection, idempotency, concurrency, duplicate events, every payment failure state, sign-in, roles, tenant isolation |
| `npm run e2e:testnet` | With the server running, drives staff and a mobile-style member through the whole flow on **live testnet** and rewrites `docs/EVIDENCE.md` |
| `npm run evidence:snapshot` | Right after `e2e:testnet`: saves a signed copy of every testnet transaction cited in `docs/EVIDENCE.md` and `docs/EVIDENCE-APP-RUN.md` to `docs/evidence/`, so the evidence survives a testnet reset |
| `npm run evidence:verify` | Checks that saved copy offline (transaction hash, signature, memo, anchored root); needs no network |
| `npm run db:reset` | Recreates the application database (new sign-in details on next start) |
| `npm run db:stop` | Stops the local PostgreSQL |

## Run the mobile app (Android)

Requirements: Android SDK and JDK 17 (already set up if you can build any React Native app), a phone with
USB debugging **or** an emulator.

```bash
cd mobile
npm install
npm run android               # builds, installs and starts the app (first build takes a while)
```

In another terminal, from the repository root, forward the API port to the phone:

```bash
npm run mobile:reverse        # adb reverse tcp:4100 and tcp:8081
```

Then in the app: **I have an invitation** → pick the country → enter a member's phone number and invitation
code from `data/initial-credentials.txt` → choose a 6-digit PIN.

Mobile tests: `cd mobile && npm test`.

A debug APK is written to `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.
Details and the release checklist are in [mobile/README.md](mobile/README.md).

## Demonstration script

**Deliverable 1** (admin web, signed in as Teller then Treasurer)
1. *Teller* → record a deposit. The receipt shows **On-chain pending**.
2. Sign in as Treasurer → *On-chain audit* → **Anchor pending records now** → follow the explorer link to the Stellar testnet transaction.
3. *Finance · Journal* → open the entry → **Verify this record** → three green checks.
4. Change the record directly in the database, bypassing the app:
   `psql -h 127.0.0.1 -p 5433 -U kooptrust kooptrust -c "UPDATE ledger_transactions SET amount_minor = amount_minor + 5000000 WHERE receipt_no = 'UMJ-...'"`
5. **Verify this record** again → **Does not match**, with the committed hash and the current hash. The public *Verify a receipt* page shows Mismatch too.
6. Undo the change (`- 5000000`) → verification passes again.

**Deliverable 2** (mobile app + admin web)
1. Mobile: accept the invitation, then *Wallet* → **Set up my wallet** → **Add funds** (simulated mobile money; test asset issued on testnet).
2. Mobile: *Pay* → Monthly Savings → **Get quote** → check amount, fee, rate, expiry → **Pay** → enter PIN. The phone signs and submits; the screen moves to *Confirming…* then *Payment received* → **View receipt**.
3. Admin web (Treasurer): *Payments log* shows the payment mapped to one ledger entry with the testnet transaction hash, and each confirmation event with its delivery count.
4. Failure cases are exercised by `npm run e2e:testnet` (underpaid, wrong asset, expired and late, missing reference, invalid hashes, duplicates) and listed with transaction links in `docs/EVIDENCE.md`. Exceptions appear in the *Payments log* for a Treasurer to resolve with a reason.

## Security summary

- Passwords and PINs are hashed with scrypt; session tokens and invitation codes are stored only as SHA-256 hashes. Five wrong attempts lock an account for 15 minutes.
- Every API route declares the permission it needs. Tenant and member scope come from the session, never from the request.
- Member wallet keys never leave the phone (Android Keystore). The server stores a public key only.
- Server-side Stellar keys (anchor, issuer, treasuries) are testnet keys in `data/testnet-accounts.json`, git-ignored. The server refuses to start against a non-testnet network.
- Before any deployment: put the API behind HTTPS, set `DATABASE_URL` to a managed PostgreSQL with a non-superuser role, change the seeded staff passwords and delete `data/initial-credentials.txt`.
