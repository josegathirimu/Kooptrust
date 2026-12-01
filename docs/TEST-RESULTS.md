# Automated test results

| Suite | Last run | Result |
|---|---|---|
| Server (`npm test`) | 30 November 2026, in the project and again in a clean copy after `npm ci` | **47 of 47** passed |
| Mobile (`cd mobile && npm test`) | 30 November 2026 | **4 of 4** passed |
| Mobile type check and lint (`npx tsc --noEmit`, `npx eslint . --quiet`) | 30 November 2026 | no errors |
| Live testnet (`npm run e2e:testnet`) | 22 November 2026 | **31 of 31** checks, see [EVIDENCE.md](EVIDENCE.md) |
| Saved testnet transactions (`npm run evidence:verify`) | 30 November 2026 | **15 of 15** verified offline; a copy with one memo character changed is rejected |

The mobile suite did not load before 30 November (a Jest configuration problem). It was repaired that day, and the
app screens and the wallet code are now covered by it.

## Server tests

Output below is from 22 November 2026 (Node v24.11.1, PostgreSQL 17); the 30 November runs passed the same 47 tests. Each test runs in its own database schema with a fake Stellar gateway, so no network is needed. The live-testnet run is in [EVIDENCE.md](EVIDENCE.md).

```text
✔ canonical JSON is independent of key order and the hash is deterministic
✔ Merkle proofs verify for every leaf and fail for a foreign leaf (1..9 leaves)
✔ every posted transaction gets exactly one audit event; balances come from the ledger
✔ posting is idempotent, including two concurrent requests with the same key
✔ concurrent withdrawals cannot overdraw a member account
✔ anchoring commits a batch root on (fake) testnet and each record verifies
✔ each cooperative gets its own anchor batch (records are never mixed across tenants)
✔ TAMPER DETECTION: changing the amount of an anchored record makes verification fail
✔ TAMPER DETECTION: changing a journal line, the member, the date or the reference is detected
✔ TAMPER DETECTION: an attacker who also rewrites the stored hash is still caught by the on-chain root
✔ untouched records in the same batch still verify after another record is tampered with
✔ PRIVACY: nothing sent on-chain contains personal data - only a 32-byte root
✔ FAILURE: a rejected anchor leaves the ledger untouched, shows FAILED, and a retry succeeds
✔ IDEMPOTENT RETRY: a lost response does not anchor the same root twice
✔ pending records report PENDING and still detect local tampering before anchoring
✔ Stellar unavailable: verification reports CHAIN_UNAVAILABLE instead of a false result
✔ reversal is a new linked entry with its own audit event; the original is kept and cannot be reversed twice
✔ quote: asset amount covers amount + fee at the cooperative rate, rounded up to 7 decimals
✔ payment instructions: testnet destination, approved asset + issuer, unique reference, expiry
✔ per-cooperative configuration: Kenyan and Nigerian cooperatives quote in their own currency, rate and treasury
✔ HAPPY PATH: confirmed contribution is mapped to exactly one ledger entry with the tx reference
✔ HAPPY PATH: loan repayment reduces the loan balance and the entry can be anchored and verified
✔ DUPLICATE EVENT: the same confirmation delivered again (in any way) never double-credits
✔ DUPLICATE EVENT under a race: the first delivery arriving 5 times at once posts exactly one ledger entry
✔ DUPLICATE PAYMENT: a second on-chain payment with the same reference is flagged, not credited
✔ UNDERPAID / OVERPAID: parked as exceptions, nothing credited until staff resolve with a reason
✔ WRONG ASSET and MISSING REFERENCE are never credited
✔ counterfeit asset (same code, different issuer) is rejected
✔ a reference paid into ANOTHER cooperative's treasury is not credited to either
✔ EXPIRED quote: unpaid intent expires; a payment after expiry is LATE; a refreshed quote can be paid
✔ DELAYED confirmation: a payment made in time but detected after expiry is still honoured
✔ INVALID REFERENCES: malformed, unknown and unrelated transaction hashes are rejected with clear errors
✔ FAILED submission reported by the wallet moves the intent to FAILED and it can be re-quoted
✔ LEDGER EXCEPTION: confirmed on-chain but not postable (loan already cleared) is parked, not lost
✔ validation: over-repayment and non-positive amounts are refused before any quote is issued
✔ payment, ledger and anchoring states stay separate: an anchoring outage does not block or duplicate a payment
✔ NON-CUSTODIAL WALLET: server stores only a public key; mock on-ramp needs an activated wallet with a trustline
✔ every data route refuses requests without a valid session
✔ staff sign-in: wrong password is rejected, repeated failures lock the account
✔ passwords, PINs, tokens and invitation codes are never stored in clear text
✔ member onboarding: invitation + phone + PIN, single use, weak PINs refused, then PIN login works
✔ RBAC: each role can do only what its permissions allow
✔ staff-assisted entries record who acted, and the audit log keeps it
✔ TENANT ISOLATION: staff of one cooperative can never read or change another cooperative's data
✔ MEMBER ISOLATION: a member sees only their own records, even inside the same cooperative
✔ public receipt check works without sign-in and exposes no member data
✔ logout revokes the session immediately
ℹ tests 47
ℹ suites 0
ℹ pass 47
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 76716.0421
```

## Mobile tests

```text
√ a signed-out phone opens on the welcome screen
√ wallet keys are created on the device and restore from the recovery key
√ the wallet refuses to sign for any network other than Stellar testnet
√ transaction bytes are encoded as standard base64

Tests:       4 passed, 4 total
```
