import assert from 'node:assert/strict';

// Only for the invented household prepared by createInstallation.
export function reviewEmptyFleet({ read, write }) {
  const { devices } = read('household/hardware/devices.yml');
  assert(Object.values(devices).every(device => device.type === 'screen' && device.content_control?.provider !== 'phone-inbox'),
    'The empty NFC review requires a synthetic household without phones');
  write('system/auth/nfc-contract-review.yml', {
    schema: 'nfc-contract-rollout/v1', householdId: 'default', approved: true, reviewId: 'synthetic-empty-fleet', phones: [],
  });
}
