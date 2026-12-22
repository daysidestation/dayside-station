import assert from 'node:assert/strict';
import test from 'node:test';
import { BLE_TYPES } from '../../../portable/contracts/bleTypes.mjs';
import { registeredTypes } from '../src/ble.mjs';

function assertDecoderParity(types) {
  assert.deepEqual([...types].sort(), [...BLE_TYPES].sort());
}

test('every supported BLE type has a registered decoder and vice versa', () => {
  assertDecoderParity(registeredTypes());
});

test('parity fails when a decoder is missing', () => {
  const types = registeredTypes();
  types.pop();
  assert.throws(() => assertDecoderParity(types), assert.AssertionError);
});
