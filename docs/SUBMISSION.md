# KoopTrust - Instawards evidence index

**For the Ambassador Chapter Lead.** This page lists, for each deliverable in the Statement of Work
(section 6.1), the evidence and what to look for. No technical set-up is needed to review it.

| | |
|---|---|
| Builder | Joy Wambui Githinji |
| Chapter | Kenya |
| Sprint | 1 November 2026 to 30 November 2026 |
| Source repository | REPO_URL |
| Demo video | VIDEO_URL |
| Network | **Stellar TESTNET only.** The test asset `KTUSD` has no value. No real money moved. |

> **Before you open the links.** Stellar testnet is wiped from time to time. If an explorer link says
> "not found", the network was reset; it does not mean the evidence was invented. A signed copy of every
> transaction is kept in [evidence/TESTNET-SNAPSHOT.md](evidence/TESTNET-SNAPSHOT.md), and the screenshots below
> were taken while the links were live.

## Deliverable 1 - Records sealed on Stellar, and changes detected

**What the SOW promised:** cryptographic hashes of selected cooperative financial records anchored on Stellar
testnet, the transaction reference stored, a verification routine that detects when a record no longer matches,
and no personal data on-chain.

| Evidence (SOW 6.1) | Where | What to look for |
|---|---|---|
| Source code | REPO_URL, folder `src/audit/` | `canonical.js` (how a record is hashed), `merkle.js`, `anchor-service.js` (sending to Stellar), `verify.js` (the three checks) |
| Testnet transaction | [Anchor tx `64bb362a…`](https://stellar.expert/explorer/testnet/tx/64bb362ae5fd4d02e32659f485b36248e5adceef9df9450cfb245a4137d7238f) | A successful transaction whose memo is a hash. It holds only a 32-byte fingerprint: no names, phone numbers or amounts |
| Screenshots | [screenshots/](evidence/screenshots/) `d1-*.png` | A deposit marked *On-chain pending*, then *Anchored*; *Verify this record* with three green checks; the same record after it was edited in the database, now *Does not match* |
| Verification test results | [TEST-RESULTS.md](TEST-RESULTS.md) (tests marked TAMPER DETECTION and PRIVACY); [EVIDENCE.md](EVIDENCE.md), section *Deliverable 1* | 9 of 9 live testnet checks passed, including check 7 (edit detected) and check 9 (passes again once restored) |
| Video | VIDEO_URL, 00:30-02:00 | The edit is made outside the app, and verification fails |

## Deliverable 2 - Test-asset payment mapped to the cooperative ledger

**What the SOW promised:** a member contribution and/or loan repayment paid with a Stellar testnet asset;
payment instructions, status tracking, confirmation handling, mapping to the right ledger entry, duplicate
protection and failure handling. All clearly labelled testnet-only.

| Evidence (SOW 6.1) | Where | What to look for |
|---|---|---|
| Demo recording | VIDEO_URL, 02:00-04:30 | A member pays a contribution from the mobile app; the status moves to *Confirming…* then *Payment received*; the receipt appears |
| Testnet transaction references | [Contribution `dfa9f9bb…`](https://stellar.expert/explorer/testnet/tx/dfa9f9bb56c150f56551a6656e567e9d6a29740b9551d64d0a3dfb0b2d442d38), [Loan repayment `a00751d0…`](https://stellar.expert/explorer/testnet/tx/a00751d0967d3d6bc65a61da4aa4fa300916fa67701ae3adeb56435a5c056955) | The memo (`KT-…`) is the payment reference shown to the member; it is how the payment is matched to the ledger |
| Application screenshots | [screenshots/](evidence/screenshots/) `d2-*.png` | Payment instructions (amount, fee, rate, expiry); the receipt; the admin *Payments log* showing the testnet hash next to the ledger entry |
| Corresponding ledger entries | [EVIDENCE.md](EVIDENCE.md), section *Deliverable 2*, checks 6 and 9 | Receipt `UMJ-20261122-0009`: savings KSh 12,100 → 14,100. Receipt `UMJ-20261122-0010`: loan KSh 22,000 → 16,500 |
| Duplicate and failure handling | [EVIDENCE.md](EVIDENCE.md), checks 7 and 10-17 | The same confirmation delivered 3 times is credited once. Underpaid, wrong asset, late, missing reference and rejected payments are not credited, and the member balance does not change |

## Deliverable 3 - Demonstration and handover

| Evidence (SOW 6.1) | Where |
|---|---|
| Demo video | VIDEO_URL |
| Setup guide | [README.md](../README.md) - how to run the server, the tests, the live testnet run and the Android app |
| Architecture note | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Test results | [TEST-RESULTS.md](TEST-RESULTS.md) (47 automated tests) and [EVIDENCE.md](EVIDENCE.md) (31 live testnet checks) |
| Known limitations | [LIMITATIONS.md](LIMITATIONS.md) - what is simulated, what is out of scope, the next phase |
| Testnet snapshot | [evidence/TESTNET-SNAPSHOT.md](evidence/TESTNET-SNAPSHOT.md) - a signed copy of every cited transaction, checked offline with `npm run evidence:verify` |

## What is simulated (as agreed in the SOW's out-of-scope list)

- **On-ramp and off-ramp.** Converting local currency (for example M-Pesa) to the test asset and back is a
  simulation with a fixed rate per cooperative. It is labelled *SIMULATED* in the app, the database and this
  evidence. It sits behind a provider interface, so a licensed provider can replace it in a later phase.
- **The test asset** `KTUSD` is issued by a KoopTrust testnet account and has no value.
- Everything else (the ledger, sign-in, roles, keeping each cooperative's data separate, the wallet on the phone,
  the testnet transactions) is working software.

## Five-minute check for a reviewer

1. Open the anchor transaction link in Deliverable 1. Confirm it is on **testnet**, successful, and the memo is a hash.
2. Open the contribution transaction link in Deliverable 2. Confirm its memo starts with `KT-`.
3. In [EVIDENCE.md](EVIDENCE.md), find that same `KT-` reference in check 4, and its ledger receipt in check 6.
4. Watch the video from 00:30 (record edited → verification fails) and from 02:00 (payment from the phone).
5. Read the first table in [LIMITATIONS.md](LIMITATIONS.md) for what is not included.
