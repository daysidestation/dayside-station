import { registerPrivateMediaIdentitySource } from '#system/utils/privateMediaPath.mjs';
import { sha256Bytes } from '#system/utils/sha256.mjs';
import { ManagedPackStore } from './adapters/ManagedPackStore.mjs';
import { createPackArtifactSource } from './adapters/PackArtifactSource.mjs';
import { encodeCanonicalJson } from './adapters/CatalogSignature.mjs';
import { StarterContentProvider } from './adapters/StarterContentProvider.mjs';
import { createPackInstaller } from './application/InstallPack.mjs';
import { createInstalledLibrary } from './application/InstalledLibrary.mjs';
import { imageAsset, primaryAsset, thumbnailAsset } from './domain/StarterCatalog.mjs';
import { createStarterAssetsRouter, createStarterAssetAliasesRouter } from './api/assets.mjs';

export function createStarterLibraryInvalidation() {
  const listeners = new Set();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify() {
      for (const listener of listeners) {
        try { listener(); } catch { /* A listener cannot undo a confirmed write. */ }
      }
    },
  };
}

export function registerStarterContentProvider(registry, library) {
  if (library) registry.register(new StarterContentProvider(library), { category: 'media', provider: 'starter' });
}

export function createStarterLibraryServing({
  library, release, dataRoot, mediaRoot, artifactOrigin, artifactFetch,
  freeBytes, readerVersions = {}, authorize, invalidation, snapshotRelease,
}) {
  // Setup and independent release verification use the same shipped readers.
  // A caller can explicitly disable one reader with an empty version list.
  const readers = new Map(Object.entries({
    art: ['1'], books: ['1'], fitness: ['1'], piano: ['1'], media: ['1'], school: ['1'], 'sheet-music': ['1'],
    ...readerVersions,
  }));
  const store = new ManagedPackStore({ dataRoot, mediaRoot });
  const supportsReader = (reader, version) => {
    const versions = readers.get(reader);
    return Array.isArray(versions) && versions.includes(version);
  };
  const digestPack = pack => sha256Bytes(encodeCanonicalJson(pack));
  store.rememberRetainedMedia(library.readSignedInstalledCatalog, digestPack);
  registerPrivateMediaIdentitySource(dataRoot, mediaRoot, store);
  const installed = createInstalledLibrary({
    store, digestPack, supportsReader, policy: library.reviewUpdates.readPolicy,
    openInstalledRelease: library.openInstalledRelease, subscribe: invalidation.subscribe,
  });
  const starterPacks = createPackInstaller({
    store, authorize, freeBytes: freeBytes ?? store.availableBytes.bind(store), supportsReader, digestPack,
    fetchArtifact: createPackArtifactSource({ origin: artifactOrigin, fetch: artifactFetch }),
    readPackState: installed.readPackState, onChange: invalidation.notify,
    async openRelease(pinnedRelease) {
      if (pinnedRelease) {
        const snapshot = snapshotRelease(pinnedRelease);
        return { release: snapshot, library: await library.openStarterLibrary(snapshot) };
      }
      await library.starterLibraryReady;
      return { release, library: library.starterLibrary };
    },
    checkCurrentAsset: (id, digest, pinnedLibrary) => library.reviewUpdates.checkCurrentAsset(
      id, digest, pinnedLibrary.verifyPinnedAsset,
    ),
    withCurrentPolicy: library.reviewUpdates.withCurrentPolicy,
  });
  const installedLibrary = Object.freeze({ ...installed, disablePack: starterPacks.disablePack });
  return {
    installedLibrary, starterPacks, starterAssetAliases: createStarterMediaAliases(installedLibrary),
    // Retained generations keep a migrated compatibility route closed even if
    // the currently configured catalog or verification policy is unavailable.
    hasRetainedPack(packId) {
      try {
        return store.hasRetainedPack(packId);
      } catch {
        return true;
      }
    },
    starterLibraryRouter: createStarterAssetsRouter({ library: installedLibrary }),
  };
}

function createStarterMediaAliases(installedLibrary) {
  if (!installedLibrary) return {};
  const selectors = { image: imageAsset, media: primaryAsset, thumbnail: thumbnailAsset };
  const readAlias = (id, role) => installedLibrary.readItemAsset(id, selectors[role]);
  return {
    canvas: createStarterAssetAliasesRouter({ readAlias, routes: [['/image/*splat', 'image']] }),
    local: createStarterAssetAliasesRouter({ readAlias, routes: [['/stream{/*splat}', 'media'], ['/thumbnail{/*splat}', 'thumbnail']] }),
    proxy: createStarterAssetAliasesRouter({ readAlias, routes: [['/media/stream/*splat', 'media'], ['/media{/*splat}', 'media']] }),
  };
}
