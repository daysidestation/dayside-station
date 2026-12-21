/**
 * Composition for the phone's NFC sticker taps (PhoneNfcTapIngress): the trigger
 * dispatch service and live registry this capability already built, the device
 * owner and device-trust proofs that the backend's composition root hands in.
 *
 * The `phone` reader location's secret is read from the live registry on every
 * tap, so a rotated secret needs no restart and nothing else holds it.
 *
 * @module device-dispatch/composition/phoneNfcTaps
 */
import { NfcTagManager } from '../application/NfcTagManager.mjs';
import { PhoneNfcTapIngress } from '../application/PhoneNfcTapIngress.mjs';
import { PhoneNfcTagAdmin } from '../application/PhoneNfcTagAdmin.mjs';

/**
 * @param {Object} deps
 * @param {{handleEvent: Function}} deps.triggerDispatchService
 * @param {Object} deps.triggerConfig - the live trigger registry (createTriggerApiRouter's)
 * @param {(deviceId: string) => string|null} deps.ownerOf
 * @param {{issueChallenge?: Function, verifyProof?: Function}|null} [deps.deviceProofs] - device trust
 * @param {string} [deps.location]
 * @param {Object} [deps.logger]
 * @param {PhoneNfcTagAdmin|null} [deps.tagAdmin] the phone's tag admin (createPhoneNfcTagAdmin)
 */
export function createPhoneNfcTapIngress({
  nfcUsage = null, triggerDispatchService, triggerConfig, ownerOf, deviceProofs = null, tagAdmin = null, location = 'phone', logger = console,
}) {
  return new PhoneNfcTapIngress({
    nfcUsage,
    triggerDispatchService,
    tagAdmin,
    ownerOf,
    location,
    locationToken: () => {
      const locations = triggerConfig?.nfc?.locations;
      return locations && Object.hasOwn(locations, location) ? locations[location]?.auth_token ?? null : null;
    },
    issueChallenge: deviceProofs?.issueChallenge ?? null,
    verifyProof: deviceProofs?.verifyProof ?? null,
    logger,
  });
}

/**
 * The phone's tag admin: map a tag to content or remove the mapping, from an admin
 * phone (devices.yml `nfc_admin`), gated by the device's `nfc_admin_require`.
 *
 * @param {Object} deps
 * @param {Object} deps.tags - the repository (describeNfcTag, setNfcContent, removeNfcContent, recordObserved)
 * @param {(deviceId: string) => Object|null} deps.deviceConfigOf - the device's entry in devices.yml
 * @param {(contentId: string) => Promise<{title?: string, thumb?: string}|null>} [deps.describeContent]
 * @param {{issueChallenge?: Function, verifyProof?: Function}|null} [deps.deviceProofs]
 * @param {Object} [deps.logger]
 */
export function createPhoneNfcTagAdmin({ tags, manager, householdId, userService, triggerConfig, nfcUsage, targetAllowed, ambienceOptions, deviceConfigOf, describeContent, deviceProofs = null, logger = console }) {
  return new PhoneNfcTagAdmin({
    tags,
    manager: manager ?? new NfcTagManager({tags,householdId,userService,triggerConfig,nfcUsage,targetAllowed,ambienceOptions,describeContent}),
    adminOf: (deviceId) => {
      const device = deviceConfigOf(deviceId);
      if (!device || device.nfc_admin !== true) return null;
      return { require: device.nfc_admin_require ?? 'unlock', ownerKey: device.owner ?? null };
    },
    describeContent,
    recordObserved: typeof tags?.recordObserved === 'function' ? (uid, at) => tags.recordObserved(uid, at) : null,
    issueChallenge: deviceProofs?.issueChallenge ?? null,
    verifyProof: deviceProofs?.verifyProof ?? null,
    logger,
  });
}

export default createPhoneNfcTapIngress;
