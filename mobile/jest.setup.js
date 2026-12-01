/* eslint-env jest */
// Native modules do not exist under Jest. These stand-ins let the real screens render in tests.
// react-native-get-random-values declares `let module`, which clashes with Jest's CommonJS wrapper;
// Node already provides secure randomness, so the polyfill is not needed here.
jest.mock('react-native-get-random-values', () => ({}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY' },
  getGenericPassword: jest.fn(async () => false),
  setGenericPassword: jest.fn(async () => true),
  resetGenericPassword: jest.fn(async () => true),
}));
jest.mock('@react-native-clipboard/clipboard', () => ({ __esModule: true, default: { setString: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
