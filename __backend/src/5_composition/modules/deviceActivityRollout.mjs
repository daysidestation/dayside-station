const validId = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

/** One wrong ID is left out; the screens beside it keep their place. */
function idsOf(record, role, logger) {
  return new Set([...record[role]].filter(id => {
    const valid = typeof id === 'string' && validId.test(id);
    if (!valid) logger?.warn?.('device-activity.rollout.entry-ignored', { role, id: String(id).slice(0, 128) });
    return valid;
  }));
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
            record.version === 1 && Array.isArray(record.publishers) && Array.isArray(record.readers)) {
          publishers = idsOf(record, 'publishers', logger);
          readers = idsOf(record, 'readers', logger);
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
