import { expect, it } from 'vitest';
import { evaluateRehearsalGate } from './recordingRehearsalGate.mjs';

it('requires proof and explicit confirmations even with no input', () => {
  expect(evaluateRehearsalGate()).toEqual({ ready: false, missing: [
    'synthetic-proof', 'receiver-inventory', 'home-idle', 'device-confirmation',
    'screen-check', 'visible-readings', 'abort-plan', 'handback-plan',
  ] });
});

it('never echoes private input or accepts inherited confirmations', () => {
  const operatorChecks = Object.create({ 'home-idle': true });
  expect(evaluateRehearsalGate({ proof: { samples: ['private'] }, operatorChecks }))
    .toEqual(evaluateRehearsalGate());
});
