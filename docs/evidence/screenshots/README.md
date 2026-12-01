# Screenshots

Taken on 30 November 2026 during the run described in [EVIDENCE-APP-RUN.md](../../EVIDENCE-APP-RUN.md), while the
testnet transactions were live. Admin web: Chrome. Member app: Android emulator. `d2-3-confirming` is a frame
of the screen recording, because that state lasts only a few seconds. No passwords, invitation codes, PINs or
recovery keys appear in any image. People and cooperatives are fictional.

| File | Shows |
|---|---|
| `d0-1-dashboard` | Admin web dashboard |
| `d1-1-pending` | A teller deposit: receipt with *On-chain pending* |
| `d1-2-anchored` | On-chain audit after anchoring |
| `d1-3-explorer` | That anchor on Stellar Expert (testnet), memo in hex |
| `d1-4-verified` | *Verify this record*: three checks pass |
| `d1-5-mismatch` | After the amount was edited in the database: *Does not match* |
| `d1-6-public-mismatch` | Public page, not signed in: *Mismatch* |
| `d1-7-restored` | Value restored: verification passes again |
| `d2-0-welcome`, `d2-0-home` | Member app: welcome and home |
| `d2-1a-wallet-setup`, `d2-1-wallet` | Wallet before set-up, and funded by the simulated on-ramp |
| `d2-2a-amount`, `d2-2-quote`, `d2-2b-instructions`, `d2-2c-approve` | Amount, quote, full payment instructions, PIN approval |
| `d2-3-confirming`, `d2-4-received` | Status: *Confirming…*, then *Payment received* |
| `d2-5-receipt`, `d2-5b-receipt-verified` | Receipt, verified in the app |
| `d2-6-payments-log` | All payments and confirmation events, including *2 duplicates ignored* |
| `d2-6b-payment-mapped`, `d2-6c-ledger-entry` | The app payment mapped to ledger entry UMJ-20261130-0013 |
| `d2-7-exception-wrong-asset`, `d2-7b-exception-late`, `d2-7c-underpaid-resolved` | Failure handling (payments from the 22 November run) |
| `d2-8-explorer` | The app payment on Stellar Expert (memo shown in base64) |
