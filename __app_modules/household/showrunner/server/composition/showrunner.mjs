/**
 * Showrunner: a live family event run from an admin's phone.
 * Reference: __docs/reference/household/showrunner.md
 */
import { PianoStageGateway } from '../application/PianoStageGateway.mjs';
import { ScreenRoomGateway } from '../application/ScreenRoomGateway.mjs';
import { ShowContent } from '../application/ShowContent.mjs';
import { ShowrunnerService } from '../application/ShowrunnerService.mjs';
import { YamlShowStore } from '../adapters/YamlShowStore.mjs';
import { createShowrunnerRouter } from '../api/showrunner.mjs';
import { displayParams } from '#shared/contracts/media/commands.mjs';
import { profileRoles, rolesAllow } from '#shared/contracts/rolePermissions.mjs';

/**
 * Who is signed in. Scoped sign-in sets `authIdentity`; the older sign-in sets only a
 * verified `user`. A device, a room or being on the home network is nobody.
 */
export function signedInPerson(req, householdId) {
  const identity = req.authIdentity;
  if (identity) {
    if (identity.actor?.kind !== 'account' || (identity.householdId ?? householdId) !== householdId) return null;
    return identity.membership?.storageKey ?? identity.membership?.personId ?? null;
  }
  return req.user?.sub && req.user.hid === householdId ? req.user.sub : null;
}

/**
 * @param {object} deps
 * @param {(deviceId: string, command: 'stage'|'display', params: object, commandId: string) => Promise<object>} deps.sendCommand
 * @param {object} deps.screen DeviceScreenControlService
 * @param {object} deps.scheduler NodeApplicationScheduler
 */
export function createShowrunner({
  directory, householdId, userService, displayName, deviceKnown, contentCatalog, artService, sessions, sendCommand, screen, tracker,
  wakeAndLoad, fleet, receivers, hasActiveCall, scheduler, publish, newId, logger,
}) {
  const clock = { now: () => Date.now(), wait: (milliseconds) => scheduler.wait(milliseconds) };
  const profileOf = (userId) => {
    const profile = userService.getProfile(userId);
    return profile && (profile.household_id ?? householdId) === householdId ? profile : null;
  };
  const shared = { sessions, receivers, clock, scheduler, newId, logger };
  const service = new ShowrunnerService({
    store: new YamlShowStore({ directory, logger }),
    content: new ShowContent({ catalog: contentCatalog, looks: artService, clock, scheduler, logger }),
    gateways: {
      piano: new PianoStageGateway({ ...shared, screen, sendStage: (id, params, commandId) => sendCommand(id, 'stage', params, commandId) }),
      screen: new ScreenRoomGateway({
        ...shared, tracker, wakeAndLoad, fleet, hasActiveCall,
        sendDisplay: (id, ref, commandId, how) => sendCommand(id, 'display', displayParams(ref, how), commandId),
      }),
    },
    people: (userId) => { const profile = profileOf(userId); return profile ? { id: userId, name: displayName(profile, userId) } : null; },
    deviceKnown, clock, scheduler, publish, logger,
  });
  service.start();
  const router = createShowrunnerRouter({
    service,
    callerOf: (req) => { const userId = signedInPerson(req, householdId); return { userId, canRun: Boolean(userId) && rolesAllow(profileRoles(profileOf(userId)), 'shows.run') }; },
  });
  logger.info?.('showrunner.ready', {});
  return { router, service, stop: () => service.stop() };
}
