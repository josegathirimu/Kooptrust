# KoopTrust - evidence run through the real apps (30 November 2026)

> **STELLAR TESTNET.** Every transaction below is on the Stellar **test** network. `KTUSD` is a test asset
> with no value. No real money moved. The on/off-ramp provider is a labelled simulation.

[EVIDENCE.md](EVIDENCE.md) is the scripted run through the API (31 checks, 22 November). This page is a second,
separate run through the **screens people actually use**: the cooperative admin web in Chrome and the Android
member app. It is the run shown in the demo video and the screenshots.

**How it was run.** The admin web and API ran on the builder's computer. The member app was the debug Android
build on an Android 36 **emulator** set to a phone-sized screen (the installed system image is Android TV; no
physical phone was used for this run). Clicks and taps were driven by a script so that they could be recorded;
the server, database, app code and Stellar testnet transactions were the real ones. Sign-in steps were kept
off-camera. The edit in Deliverable 1 was made and reversed twice; the second pass is the one shown.
The people and the cooperative are fictional.

## Deliverable 1 - seal a record, change it, detect the change

| # | Step | Result | Evidence |
|---|---|---|---|
| 1 | Teller records a M-Pesa deposit; the receipt shows *On-chain pending* | PASS | receipt UMJ-20261130-0012 · KSh 1,500.00 · [screenshot](evidence/screenshots/d1-1-pending.png) |
| 2 | Treasurer anchors the pending record on Stellar testnet | PASS | anchor tx [`a295a62509beb06ced827f01faa4e698afb56ea4b2adbbc3f3fdc050dfa4992e`](https://stellar.expert/explorer/testnet/tx/a295a62509beb06ced827f01faa4e698afb56ea4b2adbbc3f3fdc050dfa4992e) · ledger 6002406<br>merkle root `78b438c6a7c47bdc00660ae350ce848c2f2f62fdb9572dda1e25c4fbd0f676eb`<br>record hash `1b9040ce9102d8d32f77f2942db550634109ad5f7867b9b316da275e19f08ae0`<br>[after anchoring](evidence/screenshots/d1-2-anchored.png) · [explorer](evidence/screenshots/d1-3-explorer.png) |
| 3 | *Verify this record*: three checks pass | PASS | [Verified](evidence/screenshots/d1-4-verified.png) |
| 4 | The amount is edited directly in PostgreSQL (KSh 1,500.00 to KSh 51,500.00); verification fails on all three checks | PASS | `UPDATE ledger_transactions SET amount_minor = amount_minor + 5000000 WHERE receipt_no = 'UMJ-20261130-0012'`<br>committed `1b9040ce9102d8d32f77f2942db550634109ad5f7867b9b316da275e19f08ae0`<br>now `b2d9e9ccf1847045e71ba57f596acb7a5ab1d52fa9ddcc31fd39e1c2cce46d70`<br>[Does not match](evidence/screenshots/d1-5-mismatch.png) |
| 5 | The public page (no sign-in) also reports Mismatch and shows no member details | PASS | [Mismatch](evidence/screenshots/d1-6-public-mismatch.png) |
| 6 | The original value is restored; verification passes again | PASS | [Verified again](evidence/screenshots/d1-7-restored.png) |

## Deliverable 2 - a member pays from the mobile app

| # | Step | Result | Evidence |
|---|---|---|---|
| 1 | The wallet is created in the app; the app signs the trustline for the test asset | PASS | wallet [`GDOKBWTDK47YBVQJ3VYBKD4K23WGLJ56FQM6KXMQXWHMNPH7F64NAYOI`](https://stellar.expert/explorer/testnet/account/GDOKBWTDK47YBVQJ3VYBKD4K23WGLJ56FQM6KXMQXWHMNPH7F64NAYOI)<br>trustline tx [`0d9faa2c3904862421cfd765302fef3240ef8e4dffdbeba52624db9e296fe331`](https://stellar.expert/explorer/testnet/tx/0d9faa2c3904862421cfd765302fef3240ef8e4dffdbeba52624db9e296fe331) · [set-up screen](evidence/screenshots/d2-1a-wallet-setup.png) |
| 2 | SIMULATED on-ramp: no money moves; the test asset is issued on testnet | PASS | KSh 5,000.00 (simulated M-Pesa) to 38.7596899 KTUSD in [`b566ded2695e1807a249b7ab84911bad3270b0dea0509c1caacb8a91a414d5b0`](https://stellar.expert/explorer/testnet/tx/b566ded2695e1807a249b7ab84911bad3270b0dea0509c1caacb8a91a414d5b0) · [screenshot](evidence/screenshots/d2-1-wallet.png) |
| 3 | Payment instructions: amount, fee, rate, expiry, destination and reference | PASS | pay KSh 2,000.00, send 15.5813954 KTUSD, reference `KT-YUJHQUDABV` · [quote](evidence/screenshots/d2-2-quote.png) · [full instructions](evidence/screenshots/d2-2b-instructions.png) · [PIN approval](evidence/screenshots/d2-2c-approve.png) |
| 4 | Signed in the app and submitted; status goes *Confirming…* then *Payment received* | PASS | payment tx [`350e2a4282f6759b0de962e3c74f6ba924acf9b74ecc3cdcf47c700757efe80d`](https://stellar.expert/explorer/testnet/tx/350e2a4282f6759b0de962e3c74f6ba924acf9b74ecc3cdcf47c700757efe80d) · ledger 6002539 · [Confirming](evidence/screenshots/d2-3-confirming.png) · [Received](evidence/screenshots/d2-4-received.png) |
| 5 | The confirmation is mapped to exactly one ledger entry | PASS | ledger entry UMJ-20261130-0013 (Monthly contribution, KSh 2,000.00) · [payment](evidence/screenshots/d2-6b-payment-mapped.png) · [journal entry](evidence/screenshots/d2-6c-ledger-entry.png) |
| 6 | That ledger entry is itself sealed, and the member verifies it in the app | PASS | anchor tx [`8bf57a954ad72a1d098e3f69690eb8025e8af2bb4f57c86549e3a0e368076ba5`](https://stellar.expert/explorer/testnet/tx/8bf57a954ad72a1d098e3f69690eb8025e8af2bb4f57c86549e3a0e368076ba5) · ledger 6002541<br>merkle root `010216f55236b3e503a62561729cfc77d63fd4a5a902f7b5b813af97fc567a25` · [receipt verified](evidence/screenshots/d2-5b-receipt-verified.png) |

Loan repayment, duplicate events and failure states were exercised on live testnet in the scripted run of
22 November ([EVIDENCE.md](EVIDENCE.md), checks 7, 9 and 10-17), and were not repeated in this run. Those same
payments are visible in the admin web:
[payments log with "2 duplicates ignored"](evidence/screenshots/d2-6-payments-log.png),
[wrong asset](evidence/screenshots/d2-7-exception-wrong-asset.png),
[late payment](evidence/screenshots/d2-7b-exception-late.png),
[underpayment resolved by a treasurer](evidence/screenshots/d2-7c-underpaid-resolved.png).

## Reading the explorer pages

Stellar Expert shows memos in **base64**, so they look different from what the app shows. They are the same value:

| Transaction | Memo on Stellar Expert | Same value in the app |
|---|---|---|
| Payment of 30 Nov (text memo) | `S1QtWVVKSFFVREFCVg==` | `KT-YUJHQUDABV` (any base64 decoder shows this) |
| Anchor of 30 Nov (hash memo) | `eLQ4xqfEe9wAZgrjUM6EjC8vYv25Vy3aHiXE+9D2dus=` | `78b438c6a7c4…d0f676eb` (choose **hex** in the drop-down next to the memo) |
