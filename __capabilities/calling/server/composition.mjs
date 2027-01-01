import { YamlCallVolumeHoldStore } from './adapters/YamlCallVolumeHoldStore.mjs';
import { DirectCallMedia } from './adapters/DirectCallMedia.mjs';
import { CallLeaseService } from './application/CallLeaseService.mjs';
import { CallVolumeHold } from './application/CallVolumeHold.mjs';
import { SecureCallIdentityIssuer } from './adapters/SecureCallIdentityIssuer.mjs';
/**
 * @param {object} deps
 * @param {object} deps.kinds the kinds of call the owners place (see CallLeaseService)
 * @param {{volumeState:Function, volume:Function}} [deps.volumeService] the device fleet
 *   service behind /api/v1/device/:id/volume; when given, the server holds the TV volume
 *   around a call (duck to 5, restore on end or TV heartbeat loss).
 * @param {{list:Function, put:Function, remove:Function}} [deps.volumeHoldStore] durable
 *   held records (YamlCallVolumeHoldStore); a recent hold left by the previous
 *   process is restored at boot, an older one is dropped.
 */
export function createCallLease({ deviceService, wakeAndLoadService, volumeService = null, volumeHoldStore = null, deviceOf, kinds, notify, logger, clock, scheduler }) {
  // Event-driven module: a boot line tells an idle week from one it never started.
  logger?.info?.('homeline.ready', { wake: !!wakeAndLoadService, volumeHold: !!volumeService, durableHold: !!volumeHoldStore });
  const volumeHold = volumeService
    ? new CallVolumeHold({ volume: volumeService, logger, clock, scheduler, store: volumeHoldStore })
    : null;
  // No call survives a restart (leases live in memory), so any held record on
  // disk belongs to a call that is gone: put a recent one's level back now.
  void volumeHold?.restoreLeftovers();
  return new CallLeaseService({ deviceService, wakeAndLoadService, logger, clock, scheduler, volumeHold, deviceOf, kinds, notify,
    media: new DirectCallMedia(), identityIssuer: new SecureCallIdentityIssuer() });
}

export function createCallVolumeHoldStore({ configService }) {
  return new YamlCallVolumeHoldStore({ configService });
}
