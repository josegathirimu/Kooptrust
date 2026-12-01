# SOW compliance - every commitment against what was built

Checked on 30 November 2026 against the Statement of Work. "Met" means it was run and observed, not only coded.
The Ambassador Chapter Lead makes the formal assessment in SOW section 6.2; this is the builder's self-check.

## Section 4.1 - Deliverables

| # | SOW commitment | Status | Proof |
|---|---|---|---|
| 1.1 | Anchor cryptographic hashes of selected financial records on Stellar testnet | Met | `src/audit/anchor-service.js`; anchors [`64bb362a…`](https://stellar.expert/explorer/testnet/tx/64bb362ae5fd4d02e32659f485b36248e5adceef9df9450cfb245a4137d7238f) and [`a295a625…`](https://stellar.expert/explorer/testnet/tx/a295a62509beb06ced827f01faa4e698afb56ea4b2adbbc3f3fdc050dfa4992e) |
| 1.2 | Implement a record-hashing approach | Met | `src/audit/canonical.js`, `merkle.js`; format documented in [ARCHITECTURE.md](ARCHITECTURE.md) section 4 |
| 1.3 | Store the associated testnet transaction reference | Met | `anchor_batches.stellar_tx_hash`; [on-chain audit screen](evidence/screenshots/d1-2-anchored.png) |
| 1.4 | Verification routine that detects when the source no longer matches | Met | `src/audit/verify.js`; [mismatch](evidence/screenshots/d1-5-mismatch.png); 3 TAMPER DETECTION tests |
| 1.5 | Keep personal and sensitive data off-chain | Met | EVIDENCE.md D1 check 6; PRIVACY test; only a 32-byte root is sent |
| 2.1 | Flow for a member contribution and/or loan repayment with a testnet asset | Met (both) | Contribution [`350e2a42…`](https://stellar.expert/explorer/testnet/tx/350e2a4282f6759b0de962e3c74f6ba924acf9b74ecc3cdcf47c700757efe80d) from the app; loan repayment [`a00751d0…`](https://stellar.expert/explorer/testnet/tx/a00751d0967d3d6bc65a61da4aa4fa300916fa67701ae3adeb56435a5c056955) in the scripted run |
| 2.2 | Payment instructions | Met | [quote](evidence/screenshots/d2-2-quote.png), [full instructions](evidence/screenshots/d2-2b-instructions.png) |
| 2.3 | Transaction status tracking | Met | [Confirming](evidence/screenshots/d2-3-confirming.png), [Received](evidence/screenshots/d2-4-received.png) |
| 2.4 | Testnet confirmation handling | Met | `src/payments/watcher.js`, `processor.js` |
| 2.5 | Map a confirmed transaction to the corresponding ledger entry | Met | [UMJ-20261130-0013](evidence/screenshots/d2-6b-payment-mapped.png) |
| 2.6 | Basic duplicate-event protection | Met | EVIDENCE.md D2 check 7; [2 duplicates ignored](evidence/screenshots/d2-6-payments-log.png); 3 DUPLICATE tests |
| 2.7 | Failure-state handling | Met | EVIDENCE.md D2 checks 10-17: underpaid, wrong asset, expired, late, unmatched, invalid reference, failed |
| 3.1 | Demonstrate both flows end to end | Met | [EVIDENCE-APP-RUN.md](EVIDENCE-APP-RUN.md), demo video |
| 3.2 | Source repository or relevant code changes | Met | [github.com/josegathirimu/Kooptrust](https://github.com/josegathirimu/Kooptrust) |
| 3.3 | Setup instructions | Met | [README.md](../README.md). A clean copy was installed and its 47 server tests run on 30 November (same computer and PostgreSQL) |
| 3.4 | Architecture notes | Met | [ARCHITECTURE.md](ARCHITECTURE.md) |
| 3.5 | Test results | Met | [TEST-RESULTS.md](TEST-RESULTS.md) |
| 3.6 | Sample testnet transaction references | Met | 15, in [TESTNET-SNAPSHOT.md](evidence/TESTNET-SNAPSHOT.md) |
| 3.7 | Short demo video or live demonstration | **Action needed** | The video is made (5 min 11 s); the builder still has to upload it and add the link |

## Section 4.2 - Work items

| Line | Scope | Status |
|---|---|---|
| 1. Testnet integration and transaction handling | Connectivity, test accounts, submission, reference capture | Met: `src/stellar/` |
| 2. Record anchoring and verification | Hashing, anchoring, verification, change-detection tests | Met: `src/audit/`, `test/d1-anchoring.test.js` |
| 3. Contribution and repayment workflow | Instructions, status, validation, ledger mapping | Met: `src/payments/`, `mobile/` |
| 4. Reconciliation, duplicates, error handling | Duplicates, invalid references, failed or delayed, mismatches | Met: `src/payments/processor.js`, `test/d2-payments.test.js` |
| 5. Testing, documentation, demonstration | Tests, guides, transaction evidence, screenshots, demo | Met, apart from publishing the video link above |

## Section 5.1 - Weekly outputs

| Week | Expected output | Status |
|---|---|---|
| 1 | Testnet connection, documented proof format, first anchored proof | Met |
| 2 | Proof and verification module; a trackable test payment | Met |
| 3 | Payment-to-ledger mapping; success and failure cases; labelled mock ramp | Met |
| 4 | Testnet MVP, evidence package, handover, limitations and follow-up list | Met, apart from publishing the video link above |

The code was committed in one piece on 30 November and the evidence on 1 December, so the git history does not show week-by-week progress. The dated
testnet transactions (22 and 30 November) are the independent record of when things were working.

## Out of scope - confirmed not included

Mainnet and production (both server and app refuse any other network), real money, live fiat on/off-ramp
(simulated and labelled), production custody and key management, compliance, security audit, a full banking or
lending system.
