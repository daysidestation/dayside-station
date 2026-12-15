/**
 * The adapters over what the backend's composition root injects: the clock, the
 * device file and token check, the household's device-trust config, and the
 * owner's notification for a pending key.
 *
 * @module device-trust/adapters/householdAdapters
 */
import { IClock } from '../application/ports/IClock.mjs';
import { IDeviceDirectory } from '../application/ports/IDeviceDirectory.mjs';
import { IDeviceTrustPolicySource } from '../application/ports/IDeviceTrustPolicySource.mjs';
import { IPendingKeyNotifier } from '../application/ports/IPendingKeyNotifier.mjs';

export class SystemClock extends IClock {
  #now;

  constructor({ now = () => Date.now() } = {}) {
    super();
    this.#now = now;
  }

  nowMs() { return this.#now(); }
}

/** Over `ownerOf(deviceId)` (devices.yml `owner:`) and the phone inbox's token check. */
export class InjectedDeviceDirectory extends IDeviceDirectory {
  #ownerOf; #checkToken;

  constructor({ ownerOf, checkToken }) {
    super();
    if (typeof ownerOf !== 'function' || typeof checkToken !== 'function') {
      throw new TypeError('InjectedDeviceDirectory requires ownerOf and checkToken');
    }
    this.#ownerOf = ownerOf;
    this.#checkToken = checkToken;
  }

  ownerOf(deviceId) {
    const owner = this.#ownerOf(deviceId);
    return typeof owner === 'string' && owner ? owner : null;
  }

  checkToken(deviceId, token) { return this.#checkToken(deviceId, token); }
}

const stringList = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()) : []);

/**
 * Over the household's `device-trust/config.yml`, read each time:
 *   allowed_packages: [dev.daysidestation.dayside.phone]
 *   allowed_signers: ["<sha-256 hex of the signing certificate>"]
 * No file, or either list empty: every enrollment is refused.
 */
export class HouseholdDeviceTrustPolicySource extends IDeviceTrustPolicySource {
  #readConfig;

  /** @param {{readConfig: () => Object|null}} deps */
  constructor({ readConfig }) {
    super();
    if (typeof readConfig !== 'function') throw new TypeError('HouseholdDeviceTrustPolicySource requires readConfig');
    this.#readConfig = readConfig;
  }

  read() {
    const config = this.#readConfig() ?? {};
    return { allowedPackages: stringList(config.allowed_packages), allowedSigners: stringList(config.allowed_signers) };
  }
}

/**
 * Over a push sender the composition root makes for the household's owner
 * (`send({title, message})`). The text names the device and the kind of key, never the
 * key itself.
 */
export class NotificationPendingKeyNotifier extends IPendingKeyNotifier {
  #send;

  /** @param {{send: (push: {title: string, message: string}) => unknown}} deps */
  constructor({ send }) {
    super();
    if (typeof send !== 'function') throw new TypeError('NotificationPendingKeyNotifier requires send');
    this.#send = send;
  }

  async notifyPending({ deviceId, purpose }) {
    await this.#send({
      title: 'Device key waiting',
      // Plain words: the key id and the confirm command are in the
      // device-trust.key.enrolled log line and `device-keys list`, not on a phone.
      message: `${deviceId} made a new ${purpose} key. It is waiting to be confirmed on the home server.`,
    });
  }
}
