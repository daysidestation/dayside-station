import { InvitationService } from '../application/InvitationService.mjs';
import { lobbyFor } from '../application/lobbyModel.mjs';
import { TogetherScreens } from '../adapters/TogetherScreens.mjs';
import { EventBusTogetherAnnouncer } from '../adapters/eventbus/EventBusTogetherAnnouncer.mjs';
import { createTogetherRouter, guardScreens } from '../api/together.mjs';

/**
 * How often invitations are swept. An invitation that runs out has to leave
 * the screens within a second, so this is a second and not the chess sweep's 15.
 */
const SWEEP_MS = 1_000;

/**
 * Invitations between two screens, on the house event bus.
 *
 * `houseScreens()` answers the station's own services for its screens
 * (`devices`, `displayPower`, `handlers`); `readTogetherConfig()` is the piano
 * config's `together` block. `games.start({ title, inviter, invitee })` is the
 * live-game side, injected: nothing here imports a title.
 * `scheduler.every(ms, task)` times the sweep and returns its cancel.
 */
export function createTogetherRuntime({
  eventBus, houseScreens, readTogetherConfig, games, scheduler, rootLogger, server = null,
  idFactory = () => crypto.randomUUID().slice(0, 12), clock = Date.now,
}) {
  const logger = rootLogger.child({ module: 'game-together' });
  const screens = guardScreens(new TogetherScreens({ services: houseScreens, readTogetherConfig, logger }), logger);

  // The service keeps no list to read, so the open invitations are kept from what it announces.
  const known = new Map();
  const open = () => [...known.values()].filter((inv) => inv.state === 'waiting' && inv.expiresAt > clock());
  let service = null;
  const bus = eventBus?.broadcast
    ? new EventBusTogetherAnnouncer({ eventBus, open, forScreen: (id) => service.forScreen(id), logger })
    : null;
  const announcer = {
    changed(event, invitation) {
      if (invitation.state === 'waiting') known.set(invitation.id, invitation); else known.delete(invitation.id);
      bus?.changed(event, invitation);
    },
    screenChanged: (id) => bus?.screenChanged(id),
  };
  service = new InvitationService({ screens, games, announcer, idFactory, clock, logger });

  const stop = scheduler?.every?.(SWEEP_MS, () => {
    try { service.sweep(); } catch (error) { logger.warn?.('together.sweep-failed', { error: error.message }); }
  });
  server?.once?.('close', () => stop?.());
  return { service, router: createTogetherRouter({ service, screens, open, lobbyFor, logger }) };
}

export default createTogetherRuntime;
