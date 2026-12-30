/**
 * What one person can own and sign in with a pairing. A pairing only says which screen this is, and
 * most paired screens stand in a room for everybody, so any other type is refused, `owner:` or not.
 * A phone signs in with its own token and needs no pairing.
 */
export const PERSONAL_TYPES = new Set(['browser', 'computer']);
const isPhone = row => row.type === 'phone' || row.content_control?.provider === 'phone-inbox';

/** The login name of the one person a device-list row is for, or null: a screen in a room is nobody's, `owner:` or not. */
export const personalOwner = row => (row?.owner && (isPhone(row) || PERSONAL_TYPES.has(row.type)) ? row.owner : null);

/**
 * Whose a device is: `{ owner, pairing }` from the household's device list, read for each request.
 * Null when it signs in nobody. `pairing` is what the session then depends on; null for a phone.
 * __docs/reference/devices/ownership.md
 *
 * `tokenAccepted(deviceId, token)`: whether this is the device's own token.
 * `verifyStation(credential, householdId)`: the paired screen a five-minute session belongs to.
 */
export function createDeviceOwnerCheck({ device, householdId, tokenAccepted, isLost, verifyStation, pairings }) {
  return async ({ deviceId, token, householdId: asked }) => {
    // Devices are this household's own, so they sign nobody in to another one.
    if (asked && asked !== householdId()) return null;
    const row = device(deviceId);
    if (!row?.owner) return null;
    if (!token.startsWith('dss1~')) return tokenAccepted(deviceId, token) === true ? { owner: row.owner, pairing: null } : null;
    if (!PERSONAL_TYPES.has(row.type) || isLost(deviceId)) return null;
    const station = await verifyStation(token, householdId());
    // The name in the header is only a claim. The pairing says which device this is.
    if (station?.kind !== 'device' || station.id !== deviceId) return null;
    const pairing = pairings.of(station);
    return pairing && { owner: row.owner, pairing };
  };
}

/** Names one pairing by its record and its key. Paired again, or removed, it is another one or none. */
export function createPairings({ repository, secrets }) {
  const of = ({ householdId, credentialId }) => {
    const record = repository.read(householdId, credentialId);
    return record?.stationKey && !record.revoked
      ? { householdId, credentialId, key: secrets.digest(record.stationKey) } : null;
  };
  return { of, holds: pairing => of(pairing)?.key === pairing.key };
}
