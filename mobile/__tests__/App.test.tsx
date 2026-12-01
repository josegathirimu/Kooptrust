/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';
import {
  addTrustline,
  createKeypair,
  publicKeyFromSecret,
  toBase64,
} from '../src/lib/stellar';

test('a signed-out phone opens on the welcome screen', async () => {
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  const text = JSON.stringify(tree.toJSON());
  expect(text).toContain('I have an invitation');
  expect(text).toContain('Log in');
  await ReactTestRenderer.act(async () => tree.unmount());
});

test('wallet keys are created on the device and restore from the recovery key', () => {
  const kp = createKeypair();
  expect(kp.publicKey).toMatch(/^G[A-Z2-7]{55}$/);
  expect(publicKeyFromSecret(kp.secret)).toBe(kp.publicKey);
  expect(() => publicKeyFromSecret('not-a-key')).toThrow(/recovery key/);
});

test('the wallet refuses to sign for any network other than Stellar testnet', async () => {
  const kp = createKeypair();
  const mainnet = {
    horizonUrl: 'https://horizon.invalid',
    networkPassphrase: 'Public Global Stellar Network ; September 2015',
  };
  await expect(
    addTrustline(mainnet, kp.secret, { code: 'KTUSD', issuer: kp.publicKey }),
  ).rejects.toMatchObject({ code: 'WRONG_NETWORK' });
});

test('transaction bytes are encoded as standard base64', () => {
  for (let n = 0; n < 40; n++) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) % 256);
    expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
  }
});
