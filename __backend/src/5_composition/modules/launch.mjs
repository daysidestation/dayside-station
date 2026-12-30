import { personalOwner } from '#apps/auth/ownedDevice.mjs';
import { createLaunchRouter, createSenderOf } from '#api/v1/routers/launch.mjs';
import { playedGameId } from '#shared/contracts/media/itemFormat.mjs';
import { LaunchService } from '../../../../__capabilities/device-dispatch/server/application/LaunchService.mjs';

const CATALOG_PREFIX = 'retroarch:';
const isCatalogGame = contentId => String(contentId).startsWith(CATALOG_PREFIX);

/**
 * Starting games and apps on household screens: the service every start asks, and its routes.
 * __docs/reference/gaming/arcade-game-sessions.md ("Before a game starts")
 */
export function createLaunch({
  householdId, configService, contentCatalog, deviceLauncher, prepareLaunch, parentalSupervision, gamePlayers,
  arcade, launchOrders, rootLogger,
}) {
  const launchService = new LaunchService({
    supervision: parentalSupervision.enabled ? parentalSupervision.guard : null,
    contentCatalog,
    deviceLauncher,
    prepareLaunch,
    // The household's play hours, as the content schedule reads them. They bind children, not parents.
    loadSchedule: () => configService.reloadHouseholdAppConfig(householdId, 'games')?.schedule,
    householdTimezone: () => configService.getHouseholdTimezone(householdId),
    isParent: gamePlayers.isParent,
    launchOrders,
    // A RetroArch launch is a start of arcade play: the arcade's eligibility
    // answers (play windows, a blind meter, and, on a device whose enforcement
    // is enabled, paid game time from the household market).
    launchGate: async ({ contentId, deviceId, userId }) => (isCatalogGame(contentId)
      ? arcade.checkEligibility?.execute({ userId, deviceId, contentId }) ?? null
      : null),
    // Whoever starts a game pays for it. The meter knows it by its place in the catalog, without the prefix.
    recordStart: ({ contentId, deviceId, senderId }) => {
      if (!isCatalogGame(contentId)) return;
      arcade.recordLaunch({ deviceId, contentId: playedGameId({ catalogId: contentId.slice(CATALOG_PREFIX.length) }), startedBy: senderId });
    },
    logger: rootLogger.child({ module: 'launch-service' }),
  });
  const ownerOfDevice = id => gamePlayers.memberForLogin(personalOwner(configService.getDeviceConfig(id)));
  const senderOf = createSenderOf(ownerOfDevice);
  const router = createLaunchRouter({
    resolveAccessContext: parentalSupervision.enabled ? (req, metadata) => parentalSupervision.resolveContext(req, metadata) : null,
    ownerOfDevice,
    launchService,
    logger: rootLogger.child({ module: 'launch-api' }),
  });
  /** May the page behind this request open this game by hand? Rejects with the refusal. */
  const startCheck = (req, { contentId }) => launchService.authorizeOpened({ contentId, senderId: senderOf(req) });
  return { launchService, router, startCheck, senderOf };
}
