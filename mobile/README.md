# Kooptrust member app

Bare React Native (TypeScript, new architecture). Android is built and tested from this repository;
the iOS project is present and uses the same JavaScript, but has not been built yet (it needs a Mac).

## Screens (ids from the Kooptrust Screen Design Flow)

| Screen | File |
|---|---|
| G-01 Splash, M-01 Welcome, G-05 Accept invitation, M-02 Set PIN, G-02 Log in, PIN lock | `src/screens/AuthScreens.tsx` |
| M-08 Home, M-12 Receipt with verified-record seal and "Verify this record", payments list, More | `src/screens/HomeScreens.tsx` |
| M-14 What are you paying, M-15 Amount, M-16 Method, M-18 Quote, M-19 Payment result | `src/screens/PayScreens.tsx` |
| Wallet: setup, balance, add funds (simulated on-ramp), recovery key, restore/replace | `src/screens/WalletScreen.tsx` |

Shared components (amount display and input, status chips, seal, tracker, receipt rows, alerts) are in
`src/components/ui.tsx` and follow the Kooptrust visual system: Forest/Emerald/Marigold, Bricolage Grotesque
and Manrope, 16 px minimum body text, 48 dp minimum touch targets, icons always paired with labels,
amounts always written in full.

## How the wallet works

- `src/lib/stellar.ts` creates an ed25519 key pair on the phone, builds and signs transactions, and submits
  them straight to Horizon. It has no React Native imports, so the server's end-to-end script runs this same
  file against live testnet.
- `src/lib/secure.ts` stores the secret in the OS keystore (`react-native-keychain`), readable only while the
  device is unlocked and never backed up to another device.
- The server receives the **public key only** (`POST /member/wallet`). It cannot sign for a member.
- Paying asks for the PIN first; the PIN is checked by the server, then the phone signs.
- The member can reveal the recovery key (behind the PIN) and restore the wallet on a new phone.
- The app refuses to sign for any network other than Stellar testnet in this phase.

## Run on Android

```bash
npm install
npm run android                 # debug build on the connected device/emulator
# from the repository root, so the phone can reach the API on your computer:
npm run mobile:reverse
```

The debug build talks to `http://localhost:4100/api/v1` (see `src/config.ts`), which `adb reverse`
forwards to the API on your computer. Sign-in details for the seeded members are in
`../data/initial-credentials.txt`.

Build an installable debug APK without a device:

```bash
cd android && ./gradlew assembleDebug      # android/app/build/outputs/apk/debug/app-debug.apk
```

## Before a release build

1. Set `RELEASE_API` and `PUBLIC_VERIFY_URL` in `src/config.ts` to the real HTTPS hosts.
2. Create a release keystore and configure signing in `android/app/build.gradle` (the template still signs
   release builds with the debug key).
3. Replace the default launcher icon in `android/app/src/main/res/mipmap-*`.
4. `cd android && ./gradlew bundleRelease`.

## Checks

```bash
npx tsc --noEmit        # type-check
npm run lint
npm test                # start-up screen and wallet code
```
