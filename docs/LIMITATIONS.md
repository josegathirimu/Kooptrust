# Known limitations and next phase

## Out of scope for this Instaward (from the SOW)

- No production deployment and no mainnet transactions. Server and mobile app both refuse non-testnet networks.
- No real-money collection, payout, remittance or settlement.
- No live fiat on-ramp or off-ramp, exchange execution, liquidity, bank or mobile-money integration. The ramp provider is a **simulation** at a fixed per-cooperative rate and is labelled SIMULATED wherever it appears.
- No production custody or key-management operations, regulatory/compliance implementation, security audit or service-level guarantees.
- Not a complete cooperative banking or lending system.

## What is real in this build, and what is not yet

| Area | Built now | Not yet (candidate for the follow-on) |
|---|---|---|
| Member app | Bare React Native Android app: invitation, PIN, home, pay, wallet, receipts, verify | iOS build; self-onboarding with KYC capture (M-03 to M-07); loans application, guarantors, withdrawals, statements, notifications; languages other than English; offline cache; biometrics |
| Member wallet | Non-custodial key on the phone in the OS keystore; recovery key; restore and replace | Encrypted cloud backup or social recovery; connecting an external wallet by deep link; hardware-backed biometric unlock for signing |
| Test asset | `KTUSD` issued by a platform testnet account; no value | An approved asset and issuer per jurisdiction; issuer allow-list per cooperative |
| On/off-ramp | Provider interface with a simulated implementation | A licensed provider per country (for Kenya, an M-Pesa-connected anchor), real quotes, KYC hand-off |
| Refunds | Exceptions can be marked *refund due* with a reason | Approved refund workflow that returns the asset on-chain |
| Sign-in and roles | Staff email/password, member phone/PIN, invitations, lockout, sessions, 5 roles with route-level permissions | MFA/OTP for staff and for PIN reset, SMS delivery of invitations, custom roles, password change screens |
| Tenant isolation | `tenant_id` on every table, every query scoped from the session, tests | PostgreSQL row-level security as a second line of defence; a non-superuser application role |
| Ledger | Double entry, idempotent, immutable, reversals, concurrency-safe | Chart-of-accounts management, fees and interest, closed periods, approvals (maker/checker) on reversals |
| Admin web | Dashboard, members and invitations, teller, journal, payments log, on-chain audit, audit log | The remaining modules in the screen brief (loans, withdrawals, reconciliation, reports, settings, setup wizard), platform admin console |
| Confirmation | Horizon polling every 5 seconds per treasury from a stored cursor, single process | Streaming or queued workers, per-asset confirmation policy, alerting |
| Anchoring | Per-cooperative Merkle batches every 20 seconds, idempotent retry | Configurable batch windows, cost tracking, alert when pending exceeds a threshold, published standalone verifier |
| Server keys | Testnet keys in a git-ignored file behind one loader | KMS or custody provider, key rotation, separation of duties |
| Operations | Local run, automated tests, live testnet script | Hosting, HTTPS, CI/CD, backups and restore tests, monitoring, log shipping |
| Schema changes | Schema created at start-up (`CREATE TABLE IF NOT EXISTS`) | Versioned migrations |

## Things a reviewer should know

- **Stellar testnet resets** from time to time. After a reset, old explorer links stop working and the testnet accounts disappear: delete `data/testnet-accounts.json`, restart the server, and run `npm run e2e:testnet` to regenerate accounts and evidence. Member wallets must be set up again in the app.
- The evidence run of 30 November used the debug Android build on an emulator (Android 36, Android TV system image at a phone size). A full payment on a physical phone is not part of the recorded evidence.
- The mobile tests cover start-up and the wallet code; the payment screens are covered by the recorded run, not by automated UI tests.
- Stellar Expert shows memos in base64. [EVIDENCE-APP-RUN.md](EVIDENCE-APP-RUN.md) lists the equivalents.
- The mobile debug build reaches the API through `adb reverse`. A release build needs the API on an HTTPS host (see `mobile/README.md`).
- The seeded people, phone numbers and cooperatives are fictional.
