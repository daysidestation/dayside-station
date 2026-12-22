import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signScan } from '../src/signScan.mjs';

test('reader preserves relay fields and keeps the signing secret private', () => {
  const message = { topic: 'biometric.scan', modality: 'fingerprint', matched: true, uuid: 'stored-template' };
  const secret = 's'.repeat(48);
  const { scanner, signature, ...data } = signScan(message, { secret, now: () => 100000 });
  assert.deepEqual(data, message);
  assert.equal(scanner.at, 100000);
  assert.match(signature, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(scanner).includes(secret));
});
