# Demo video - recording script

> **A captioned video already exists**: [watch it on Google Drive](https://drive.google.com/file/d/1wn6j99mimxunCoJUlsGtCgpNJyM5I-XG/view?usp=sharing) (5 min 11 s). It was assembled
> from the real screens on 30 November 2026; its timestamps are the ones in [SUBMISSION.md](SUBMISSION.md).
> Use this script for a live demonstration, or to record a narrated version on a physical phone.

Target length **about 5 minutes**. Record the screen (admin web in a browser) and the phone (Android screen
mirroring, for example `scrcpy`, or the emulator) side by side or one after the other. Speak plainly: the
reviewer may not be technical. If you replace
the existing video, update the timestamps in [SUBMISSION.md](SUBMISSION.md).

## Before you press record

- [ ] `npm run db:start`, then `npm start`. The admin web is at http://localhost:4100.
- [ ] Phone or emulator running the app, with `npm run mobile:reverse` done.
- [ ] Use a member who has **not** set up a wallet yet (the first two seeded members are kept for phone testing).
- [ ] Have a terminal ready with the tamper command from the README (Deliverable 1, step 4), with the real receipt number.
- [ ] **Do not show on screen:** `data/initial-credentials.txt`, staff passwords, invitation codes, the wallet's
      *Recovery key*, or `data/testnet-accounts.json`. Type sign-in details off-camera or blur them afterwards.
- [ ] Close other browser tabs and notifications.

## Scene 1 - What this is (00:00-00:30)

Show the admin web dashboard.

> "This is KoopTrust, a platform for savings cooperatives. In this sprint we connected it to the Stellar
> **test** network in two ways: every financial record is sealed on Stellar so any change can be detected,
> and members can pay contributions and loan repayments with a test asset from their phone.
> Everything here is testnet: no real money."

## Scene 2 - Deliverable 1: seal a record (00:30-01:15)

1. Sign in as **Teller** → *Teller* → record a deposit for a member. Point at the receipt: **On-chain pending**.
2. Sign in as **Treasurer** → *On-chain audit* → **Anchor pending records now**.
3. Click the explorer link of the new batch. On stellar.expert, point at **testnet**, **successful** and the **memo hash**.

> "The record itself stays in our database. Only a 32-byte fingerprint goes on Stellar: no names, no phone
> numbers, no amounts."

📸 `d1-1-pending.png` (receipt with *On-chain pending*) · `d1-2-anchored.png` (*On-chain audit* after anchoring) · `d1-3-explorer.png` (stellar.expert page)

## Scene 3 - Deliverable 1: catch a change (01:15-02:00)

1. *Journal* → open that entry → **Verify this record** → three green checks.
2. In the terminal, run the `UPDATE ... amount_minor + 5000000` command.
   > "Now I change the amount directly in the database, the way an insider or an attacker could, bypassing the app."
3. **Verify this record** again → **Does not match**, showing the committed hash and the current hash.
4. Open *Verify a receipt* (public page, signed out) with the same receipt number → **Mismatch**.
5. Run the `- 5000000` command and verify once more → passes.

> "Because the fingerprint on Stellar can't be changed, even someone who edits the database can't hide it."

📸 `d1-4-verified.png` · `d1-5-mismatch.png` · `d1-6-public-mismatch.png`

## Scene 4 - Deliverable 2: wallet on the phone (02:00-02:45)

1. On the phone: **I have an invitation** → country → phone number and invitation code (off-camera) → create a PIN.
2. *Wallet* → **Set up my wallet**. Point at *Your wallet address*.
   > "The wallet key is created on the phone and never leaves it. The cooperative only knows the address."
3. **Add funds to my wallet** → simulated mobile money.
   > "Converting shillings to the test asset is **simulated**, as agreed in the scope. A licensed provider would plug in here later."

📸 `d2-1-wallet.png` (wallet set up; **recovery key hidden**)

## Scene 5 - Deliverable 2: pay a contribution (02:45-03:45)

1. *Make a payment* → Monthly Savings → **Get quote**.
   Point at *You are paying*, *You send*, *Fee*, *Rate*, the reference (memo) and the expiry.
   > "These are the payment instructions: exactly how much test asset, to which account, with which reference, until when."
2. **Approve payment** → enter PIN. The screen moves to *Confirming…* then *Payment received*.
3. **View receipt** → **Verify this record**.

📸 `d2-2-quote.png` · `d2-3-confirming.png` · `d2-4-received.png` · `d2-5-receipt.png`

## Scene 6 - Deliverable 2: the cooperative's side (03:45-04:30)

1. Admin web as **Treasurer** → *Payments log*. Open the payment: the testnet transaction hash, the one ledger
   entry it was posted to, and the confirmation events with their delivery count.
   > "Stellar may tell us about the same payment more than once. It is credited exactly once."
2. Show an exception from the end-to-end run (for example *Underpaid*): it was **not** credited and waits for a
   Treasurer's decision with a reason.
3. Click the payment's explorer link: the memo equals the reference the member saw.

📸 `d2-6-payments-log.png` · `d2-7-exception.png` · `d2-8-explorer.png`

## Scene 7 - Handover (04:30-05:00)

Show the repository page briefly: README, `docs/`.

> "The code, setup guide, architecture notes, 47 automated tests, a live testnet run with 31 checks, and a list of
> limitations and next steps are all in the repository. Thank you."

## After recording

- Save the screenshots above into `docs/evidence/screenshots/` with those exact names.
- Upload the video (YouTube *unlisted*, Loom or Google Drive with link access) and put the link
  in the first table of [SUBMISSION.md](SUBMISSION.md).
