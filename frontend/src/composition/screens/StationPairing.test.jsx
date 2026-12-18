import { describe, expect, it } from 'vitest';
import { verify } from 'node:crypto';
import { createStationKey, exportStationPublicKey, signStation } from './stationKey.js';

describe('station browser keys', () => {
  it('keeps the private key nonextractable and signs a Node-verifiable P-256 DER proof', async () => {
    const pair = await createStationKey();
    expect(pair.privateKey.extractable).toBe(false);
    const publicKey = await exportStationPublicKey(pair.publicKey);
    expect(Buffer.from(publicKey, 'base64').toString('base64')).toBe(publicKey);
    const signature = await signStation(pair.privateKey, 'challenge');
    expect(verify('sha256', Buffer.from('challenge'), {
      key: Buffer.from(publicKey, 'base64'), type: 'spki', format: 'der',
    }, Buffer.from(signature, 'base64'))).toBe(true);
  });
});
