import { rehearsalOrigin } from '#adapters/demo/rehearsalOrigin.mjs';
import {
  createEmptyStarterLibraryRouter, createPackReview, createStarterLibraryInvalidation, createStarterLibraryReviewRouter, createStarterLibraryRuntime,
  createStarterLibraryServing, createStarterPackAdminRouter, hasInstalledStarterLibrary,
  readStarterLibraryRelease, snapshotStarterRelease,
} from '../../../__capabilities/starter-library/server/public.mjs';

/**
 * The optional Starter Library: signed packs of reviewed media and lessons that
 * install into this station and then work offline.
 *
 * Null when the station names no release or policy and has never installed a pack, so an
 * ordinary household does no extra file checks.
 */
export function createStarterLibraryStation({
  dataRoot, mediaRoot, release: suppliedRelease, releaseDirectory, publicKey, reviewPublicKey, policyRoot,
  territory, reviewUrl, reviewFetch, readReviewUpdate, artifactOrigin, artifactFetch, freeBytes, readerVersions,
  authorize, logger = console,
}) {
  const installed = hasInstalledStarterLibrary(dataRoot);
  if (!suppliedRelease && !releaseDirectory && !policyRoot && !installed) return null;

  const invalidation = createStarterLibraryInvalidation();
  const open = release => createStarterLibraryRuntime({
    release, publicKey, reviewPublicKey, policyRoot, householdRoot: dataRoot, mediaRoot,
    context: { territory }, readReviewUpdate, reviewUrl, reviewFetch, onChange: invalidation.notify,
  });
  let release = suppliedRelease && snapshotStarterRelease(suppliedRelease);
  let library;
  if (releaseDirectory && !release) {
    try {
      release = readStarterLibraryRelease(releaseDirectory);
      library = open(release);
    } catch (error) {
      // A bad release directory offers no packs. The rest of the station still starts.
      logger.error?.('starter-library.release.unreadable', { code: error.code, error: error.message });
      release = undefined;
    }
  }
  library ??= open(release);
  const serving = createStarterLibraryServing({
    library, release, dataRoot, mediaRoot, artifactOrigin, artifactFetch, freeBytes, readerVersions, authorize,
    invalidation, snapshotRelease: snapshotStarterRelease,
  });
  const packReview = release ? createPackReview({
    readCatalog: async () => {
      await library.starterLibraryReady;
      return library.starterLibrary.readCatalog();
    },
    readCurrentCatalog: library.starterLibrary.readCatalog,
    readPinnedCatalog: library.starterLibrary.readPinnedCatalog,
    readCredits: library.starterLibrary.readCredits,
    readState: serving.starterPacks.readReviewState,
    readPackState: serving.installedLibrary.readPackState,
    installPack: serving.starterPacks.installPack,
  }) : undefined;

  return {
    ...library,
    ...serving,
    packReview,
    /** `checkAuthority` runs again during a long download, before anything is published. */
    createAdminRouter({ checkAuthority }) {
      const router = createStarterPackAdminRouter({ packs: serving.starterPacks, packReview, checkAuthority });
      router.use('/review', createStarterLibraryReviewRouter({ reviewUpdates: library.reviewUpdates, checkAuthority }));
      return router;
    },
  };
}

/** What `/starter-library` serves. Pages ask for the list before they know whether there is a library. */
export const installedStarterLibraryRouter = station => station?.starterLibraryRouter ?? createEmptyStarterLibraryRouter();

/** Station settings. Keys and origins come from the operator, never from a release. */
export function starterLibrarySettings(env, logger = console) {
  const read = name => env[`DAYLIGHT_STARTER_LIBRARY_${name}`] || undefined;
  let readerVersions;
  try {
    readerVersions = JSON.parse(read('READER_VERSIONS') ?? '{}');
  } catch {
    logger.warn?.('starter-library.reader-versions.invalid');
  }
  return {
    releaseDirectory: read('RELEASE_DIR'), publicKey: read('PUBLIC_KEY'), reviewPublicKey: read('REVIEW_PUBLIC_KEY'),
    policyRoot: read('POLICY_ROOT'), reviewUrl: read('REVIEW_URL'), artifactOrigin: read('ARTIFACT_ORIGIN'),
    territory: read('TERRITORY'), readerVersions,
    ...(env.DAYSIDE_DEMO_CDN === 'true' && !read('ARTIFACT_ORIGIN') ? rehearsalOrigin('/demo-cdn/artifacts') : {}),
  };
}

/**
 * Asks again, from the stored account, whether the person behind an admitted
 * Admin request is still an administrator with a live session. The permission
 * gate decided when the request arrived, and an install can outlast that.
 */
export function createAdminRecheck({ accounts, sessions, roles = {} }) {
  const admits = role => (roles[role]?.apps ?? []).some(app => app === '*' || app === 'admin');
  return async req => {
    // No signed-in person: the gate admitted the house network itself.
    if (!req.user) return (req.roles ?? []).some(admits)
      ? { allowed: true } : { allowed: false, status: 401, code: 'login_required' };
    if (req.user.sid && !sessions.isActive(req.user.sid)) return { allowed: false, status: 401, code: 'login_required' };
    const account = await accounts.getAccount(req.user.sub);
    return (account?.roles ?? []).some(admits)
      ? { allowed: true } : { allowed: false, status: 403, code: 'forbidden' };
  };
}
