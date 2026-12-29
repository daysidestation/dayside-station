/**
 * Showrunner: a live family event run from an admin's phone.
 * Reference: __docs/reference/household/showrunner.md
 */
import { AcquireTarget } from '../../../../../__capabilities/presentation/server/public.mjs';
import { TargetGateway } from '../application/TargetGateway.mjs';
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
  wakeAndLoad, fleet, receivers, hasActiveCall, scheduler, publish, newId, logger, scopedAuth, deviceScreens, resolveTarget = id => id,
}) {
  const clock = { now: () => Date.now(), wait: (milliseconds) => scheduler.wait(milliseconds) };
  const profileOf = (userId) => {
    const profile = userService.getProfile(userId);
    return profile && (profile.household_id ?? householdId) === householdId ? profile : null;
  };
  const shared = { sessions, receivers, clock, scheduler, newId, logger };
  const gateways = {
    piano: new PianoStageGateway({ ...shared, screen, sendStage: (id, params, commandId) => sendCommand(id, 'stage', params, commandId) }),
    screen: new ScreenRoomGateway({
      ...shared, tracker, wakeAndLoad, fleet, hasActiveCall,
      sendDisplay: (id, ref, commandId, how) => sendCommand(id, 'display', displayParams(ref, how), commandId),
    }),
  };
  const presentation = new AcquireTarget({
    clock, logger, gateway: new TargetGateway(gateways, logger),
    resolveTarget: alias => {
      const device = resolveTarget(alias);
      if (!device || !deviceKnown(device)) return null;
      // External page IDs dispatch to the device's main screen, just as
      // they do in wake-and-load. Internal screen addresses stay distinct.
      return deviceScreens && !deviceScreens.isInside(device) ? deviceScreens.deviceOf(device) : device;
    },
  });
  const service = new ShowrunnerService({
    store: new YamlShowStore({ directory, logger }),
    content: new ShowContent({ catalog: contentCatalog, looks: artService, clock, scheduler, logger }),
    gateways, presentation,
    people: (userId) => { const profile = profileOf(userId); return profile ? { id: userId, name: displayName(profile, userId) } : null; },
    deviceKnown, clock, scheduler, publish, logger,
  });
  service.start();
  const router = createShowrunnerRouter({
    service,
    callerOf: (req) => {
      const userId = signedInPerson(req, householdId);
      const identity = req.authIdentity;
      const expiry = req.user?.exp;
      // Scoped sign-in is switched on per household. A household still on the
      // older sign-in has no scoped session to check, so it keeps the older
      // rule. A scoped identity is always held to the scoped rule.
      const scoped = Boolean(scopedAuth && (identity || scopedAuth.routes.enabledFor?.(req)));
      const current = () => Boolean(userId) && rolesAllow(profileRoles(profileOf(userId)), 'shows.run')
        && (scoped ? Boolean(identity?.session?.id && scopedAuth.routes.isCurrent(identity)
          && scopedAuth.sessionStore.resolve({ householdId, accountId: identity.actor.id, sid: identity.session.id }))
          : !expiry || expiry * 1000 > clock.now());
      const authorized = async (action = 'showrunner.write') => current() && (!scoped || (await scopedAuth.accessService.authorize(
        { ...identity, surface: 'browser' }, action, { type: 'router', id: 'showrunner', householdId },
      )).effect === 'allow');
      return { userId, canRun: current(), guard: { current, authorized } };
    },
  });
  logger.info?.('showrunner.ready', {});
  return { router, service, presentation, stop: () => service.stop() };
}
