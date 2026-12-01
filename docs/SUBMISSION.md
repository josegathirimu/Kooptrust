# KoopTrust - Instawards evidence index

**For the Ambassador Chapter Lead.** This page lists, for each deliverable in the Statement of Work
(section 6.1), the evidence and what to look for. No technical set-up is needed to review it.

| | |
|---|---|
| Builder | Joy Wambui Githinji |
| Chapter | Kenya |
| Sprint | 1 November 2026 to 30 November 2026 |
| Source repository | [github.com/josegathirimu/Kooptrust](https://github.com/josegathirimu/Kooptrust) |
| Demo video (5 min 11 s, captioned, no sound) | [Watch on Google Drive](https://drive.google.com/file/d/1wn6j99mimxunCoJUlsGtCgpNJyM5I-XG/view?usp=sharing) (no sign-in needed) |
| Network | **Stellar TESTNET only.** The test asset `KTUSD` has no value. No real money moved. |

There are two sets of live testnet evidence:

- **Scripted run, 22 November** ([EVIDENCE.md](EVIDENCE.md)): 31 of 31 checks through the API, including a loan repayment, duplicate events and every failure case.
- **App run, 30 November** ([EVIDENCE-APP-RUN.md](EVIDENCE-APP-RUN.md)): sealing a record, detecting an edit, and paying a contribution, through the admin web and the Android member app (on an emulator). The loan repayment and failure cases were not repeated. This is what the video and screenshots show.

> **Before you open the links.** Stellar testnet is wiped from time to time. If an explorer link says
> "not found", the network was reset; it does not mean the evidence was invented. A signed copy of every
> transaction is kept in [evidence/TESTNET-SNAPSHOT.md](evidence/TESTNET-SNAPSHOT.md). All 15 were live on 30 November 2026.

## Deliverable 1 - Records sealed on Stellar, and changes detected

**What the SOW promised:** cryptographic hashes of selected cooperative financial records anchored on Stellar
testnet, the transaction reference stored, a verification routine that detects when a record no longer matches,
and no personal data on-chain.

| Evidence (SOW 6.1) | Where | What to look for |
|---|---|---|
| Source code | Repository, folder `src/audit/` | `canonical.js` (how a record is hashed), `merkle.js`, `anchor-service.js` (sending to Stellar), `verify.js` (the three checks) |
| Testnet transactions | Anchor of 30 Nov: [`a295a625…`](https://stellar.expert/explorer/testnet/tx/a295a62509beb06ced827f01faa4e698afb56ea4b2adbbc3f3fdc050dfa4992e)<br>Anchor of 22 Nov: [`64bb362a…`](https://stellar.expert/explorer/testnet/tx/64bb362ae5fd4d02e32659f485b36248e5adceef9df9450cfb245a4137d7238f) | *Successful*, on *testnet*, memo type HASH. It holds only a 32-byte fingerprint: no names, phone numbers or amounts |
| Screenshots | [1 Pending](evidence/screenshots/d1-1-pending.png) · [2 Anchored](evidence/screenshots/d1-2-anchored.png) · [3 Explorer](evidence/screenshots/d1-3-explorer.png) · [4 Verified](evidence/screenshots/d1-4-verified.png) · [5 Does not match](evidence/screenshots/d1-5-mismatch.png) · [6 Public page: Mismatch](evidence/screenshots/d1-6-public-mismatch.png) · [7 Restored](evidence/screenshots/d1-7-restored.png) | The same receipt, UMJ-20261130-0012, all the way through. In 5 the amount was edited in the database and all three checks fail |
| Verification test results | [TEST-RESULTS.md](TEST-RESULTS.md) (tests marked TAMPER DETECTION and PRIVACY); [EVIDENCE.md](EVIDENCE.md), section *Deliverable 1* | 9 of 9 live testnet checks passed, including check 7 (edit detected) and check 9 (passes again once restored) |
| Video | 00:16-02:01 | The edit is made outside the app at 01:11; verification fails at 01:24 |

## Deliverable 2 - Test-asset payment mapped to the cooperative ledger

**What the SOW promised:** a member contribution and/or loan repayment paid with a Stellar testnet asset;
payment instructions, status tracking, confirmation handling, mapping to the right ledger entry, duplicate
protection and failure handling. All clearly labelled testnet-only.

| Evidence (SOW 6.1) | Where | What to look for |
|---|---|---|
| Demo recording | Video, 02:01-04:58 | A member pays a contribution from the mobile app; *Confirming…* then *Payment received* (03:13); the receipt is verified (03:39) |
| Testnet transaction references | Contribution from the app: [`350e2a42…`](https://stellar.expert/explorer/testnet/tx/350e2a4282f6759b0de962e3c74f6ba924acf9b74ecc3cdcf47c700757efe80d)<br>Contribution, scripted: [`dfa9f9bb…`](https://stellar.expert/explorer/testnet/tx/dfa9f9bb56c150f56551a6656e567e9d6a29740b9551d64d0a3dfb0b2d442d38)<br>Loan repayment, scripted: [`a00751d0…`](https://stellar.expert/explorer/testnet/tx/a00751d0967d3d6bc65a61da4aa4fa300916fa67701ae3adeb56435a5c056955) | The memo is the payment reference (`KT-…`) shown to the member. Stellar Expert displays it in base64: `S1QtWVVKSFFVREFCVg==` is `KT-YUJHQUDABV` |
| Application screenshots | [Wallet](evidence/screenshots/d2-1-wallet.png) · [Quote](evidence/screenshots/d2-2-quote.png) · [Instructions](evidence/screenshots/d2-2b-instructions.png) · [Confirming](evidence/screenshots/d2-3-confirming.png) · [Received](evidence/screenshots/d2-4-received.png) · [Receipt verified](evidence/screenshots/d2-5b-receipt-verified.png) · [Payments log](evidence/screenshots/d2-6-payments-log.png) · [Payment mapped](evidence/screenshots/d2-6b-payment-mapped.png) · [Explorer](evidence/screenshots/d2-8-explorer.png) | Amount, fee, rate, expiry and reference; the testnet hash next to its ledger entry; TESTNET and SIMULATED labels |
| Corresponding ledger entries | [Journal entry](evidence/screenshots/d2-6c-ledger-entry.png); [EVIDENCE.md](EVIDENCE.md), *Deliverable 2*, checks 6 and 9 | App run: UMJ-20261130-0013, KSh 2,000. Scripted run: UMJ-20261122-0009, savings KSh 12,100 → 14,100; UMJ-20261122-0010, loan KSh 22,000 → 16,500 |
| Duplicate and failure handling | [EVIDENCE.md](EVIDENCE.md), checks 7 and 10-17; [2 duplicates ignored](evidence/screenshots/d2-6-payments-log.png) · [Wrong asset](evidence/screenshots/d2-7-exception-wrong-asset.png) · [Late](evidence/screenshots/d2-7b-exception-late.png) · [Underpaid](evidence/screenshots/d2-7c-underpaid-resolved.png); video 04:17-04:58 | The same confirmation delivered 3 times is credited once. Underpaid, wrong asset, late, missing reference and rejected payments are not credited, and the member balance does not change |

## Deliverable 3 - Demonstration and handover

| Evidence (SOW 6.1) | Where |
|---|---|
| Demo video | [Watch on Google Drive](https://drive.google.com/file/d/1wn6j99mimxunCoJUlsGtCgpNJyM5I-XG/view?usp=sharing). SHA-256 of the file: `de3f7f0ec0c8cf1421824bee3cd49387b2914441793acbc9a11f92de47537fde` |
| Setup guide | [README.md](../README.md) - how to run the server, the tests, the live testnet run and the Android app |
| Architecture note | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Test results | [TEST-RESULTS.md](TEST-RESULTS.md) (47 server tests, 4 mobile tests), [EVIDENCE.md](EVIDENCE.md) (31 live testnet checks), [EVIDENCE-APP-RUN.md](EVIDENCE-APP-RUN.md) |
| Known limitations | [LIMITATIONS.md](LIMITATIONS.md) - what is simulated, what is out of scope, the next phase |
| Testnet snapshot | [evidence/TESTNET-SNAPSHOT.md](evidence/TESTNET-SNAPSHOT.md) - a signed copy of every cited transaction, checked offline with `npm run evidence:verify` |
| SOW cross-check | [SOW-COMPLIANCE.md](SOW-COMPLIANCE.md) - every SOW commitment against what was built |

## What is simulated (as agreed in the SOW's out-of-scope list)

- **On-ramp and off-ramp.** Converting local currency (for example M-Pesa) to the test asset and back is a
  simulation with a fixed rate per cooperative. It is labelled *SIMULATED* in the app, the database and this
  evidence. It sits behind a provider interface, so a licensed provider can replace it in a later phase.
- **The test asset** `KTUSD` is issued by a KoopTrust testnet account and has no value.
- Everything else (the ledger, sign-in, roles, keeping each cooperative's data separate, the wallet in the app,
  the testnet transactions) is working software.

## Five-minute check for a reviewer

1. Open [`a295a625…`](https://stellar.expert/explorer/testnet/tx/a295a62509beb06ced827f01faa4e698afb56ea4b2adbbc3f3fdc050dfa4992e). Confirm it says *testnet* and *Successful*, and choose **hex** next to the memo: it starts with `78b438c6`.
2. Open [the mismatch screenshot](evidence/screenshots/d1-5-mismatch.png). Under *On-chain anchor*, the Merkle root is that same value; the record as edited no longer leads to it.
3. Open [`350e2a42…`](https://stellar.expert/explorer/testnet/tx/350e2a4282f6759b0de962e3c74f6ba924acf9b74ecc3cdcf47c700757efe80d). Confirm 15.5813954 KTUSD was sent, with memo `S1QtWVVKSFFVREFCVg==` (base64 for `KT-YUJHQUDABV`).
4. Open [the payment screen](evidence/screenshots/d2-6b-payment-mapped.png): the same transaction and reference, mapped to ledger entry UMJ-20261130-0013.
5. Watch [the video](https://drive.google.com/file/d/1wn6j99mimxunCoJUlsGtCgpNJyM5I-XG/view?usp=sharing) from 01:11 (record edited, verification fails) and from 02:46 (payment from the app).
6. Read the first table in [LIMITATIONS.md](LIMITATIONS.md) for what is not included.
