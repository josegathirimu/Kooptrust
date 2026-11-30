// Must be imported before anything that touches Stellar.
// - secure random numbers for key generation (backed by the OS)
// - Buffer, which the Stellar libraries expect
import 'react-native-get-random-values';
import { Buffer } from 'buffer';

if (typeof (globalThis as any).Buffer === 'undefined') (globalThis as any).Buffer = Buffer;
