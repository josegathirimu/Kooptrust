// Where the KoopTrust API lives.
//
// Development: the app talks to http://localhost:4100 on the phone/emulator, which is forwarded to your
// computer with `npm run mobile:reverse` (adb reverse). That works for USB devices and emulators alike.
// Release builds must point at an HTTPS URL: set API_BASE_URL below before building.
const DEV_API = 'http://localhost:4100/api/v1';
const RELEASE_API = 'https://api.kooptrust.example/api/v1'; // TODO(deploy): replace with the real HTTPS host

export const API_BASE_URL = __DEV__ ? DEV_API : RELEASE_API;
export const PUBLIC_VERIFY_URL = __DEV__ ? 'http://localhost:4100/#/verify/' : 'https://app.kooptrust.example/#/verify/';
export const POLL_MS = 3000;
