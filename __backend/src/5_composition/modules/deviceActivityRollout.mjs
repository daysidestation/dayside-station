const validId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

function validIds(ids) {
  return Array.isArray(ids) && [...ids].every(id => typeof id === 'string' && validId.test(id));
}

export function loadDeviceActivityRollout({ dataService, configService, logger }) {
  let householdId;
  let publishers = new Set();
  let readers = new Set();
  try {
    householdId = configService.getDefaultHouseholdId();
    if (typeof householdId === 'string' && householdId.trim()) {
      const entry = dataService.household.readStrictEntry('hardware/device-activity', householdId);
      if (entry?.found === true) {
        const record = entry.value;
        if (record && Object.keys(record).length === 3 &&
            ['version', 'publishers', 'readers'].every(key => Object.hasOwn(record, key)) &&
            record.version === 1 && validIds(record.publishers) && validIds(record.readers)) {
          publishers = new Set(record.publishers);
          readers = new Set(record.readers);
        } else {
          logger?.warn?.('device-activity.rollout.invalid');
        }
      }
    }
  } catch {
    logger?.warn?.('device-activity.rollout.invalid');
  }
  return Object.freeze({
    canPublish: (household, deviceId) => household === householdId && publishers.has(deviceId),
    canRead: (household, principalId) => household === householdId && readers.has(principalId)
  });
}
