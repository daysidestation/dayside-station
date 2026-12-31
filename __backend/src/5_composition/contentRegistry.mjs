import { registerFreshVideoProvider, registerOnlineVideoProviders, registerPlexLiveTvProvider } from "../../../__app_modules/media/media-library/server/composition/content-providers.mjs";
import { registerArtCanvasSources } from '../../../__app_modules/media/art/server/composition/canvas-providers.mjs';
import { pianoCurriculumEnrichment } from '../../../__app_modules/learning/piano/server/composition/plex-curriculum.mjs';
// Installed content-source assembly; retains product registration and ordering.
import { createCatalogSources, registerRemoteCatalogSources, registerTextCatalogSources } from '../../../__capabilities/content-catalog/server/composition/installation.mjs';

// Content domain imports

import { AppRegistryAdapter } from "../../../__capabilities/content-catalog/server/adapters/providers/app-registry/AppRegistryAdapter.mjs";
import { RetroArchAdapter } from "../../../__capabilities/content-catalog/server/adapters/providers/retroarch/RetroArchAdapter.mjs";











// Content adapter manifests (for category/provider metadata)

import appRegistryManifest from "../../../__capabilities/content-catalog/server/adapters/providers/app-registry/manifest.mjs";
import { SCREEN_APP_DEFINITIONS } from "../../../__capabilities/screen-host/portable/appIds.mjs";



import { registerStarterContentProvider } from '../../../__capabilities/starter-library/server/public.mjs';

export function createContentRegistry(config, deps = {}) {
  const { registry, savedQueryService, queryReading, sequenceStore, httpClient, mediaProgressMemory, app } = createCatalogSources(config, deps, { curriculumEnrichment: pianoCurriculumEnrichment });

  // Register FreshVideoAdapter for freshvideo: prefix (teded, kidnuz, etc.)
  // Uses FileAdapter for file listing and mediaProgressMemory for watch state
  registerFreshVideoProvider({ registry, config, mediaProgressMemory });

  // Register StreamAdapter for `stream:` prefix — arbitrary online URLs.
  registerOnlineVideoProviders({ registry, deps });

  // Register `plex-live:` — Plex's free live TV channels (needs the Plex token).
  registerPlexLiveTvProvider({ registry, config, deps });

  registerRemoteCatalogSources(registry, config, httpClient, { logger: deps.logger ?? null });

  registerArtCanvasSources({ registry, config, httpClient, app });

  registerTextCatalogSources(registry, config, mediaProgressMemory, deps.logger ?? null, {
    // The household's edition per canon text and volume, set in /admin (spec 2026-12-15).
    editionDefaults: () => deps.configService?.getHouseholdAppConfig?.(null, 'text-editions') ?? null,
  });
  registerStarterContentProvider(registry, config.starterLibrary);

  // Native app content ids (app:webcam, app:weekly-review, ...): the same apps the screens offer.
  const appDefs = SCREEN_APP_DEFINITIONS;
  registry.register(
    new AppRegistryAdapter({ apps: appDefs }),
    { category: appRegistryManifest.capability, provider: appRegistryManifest.provider }
  );

  // Register RetroArchAdapter if games config exists
  if (config.games?.config) {
    registry.register(
      new RetroArchAdapter({
        config: config.games.config,
        catalogReader: config.games.catalogReader,
        catalog: config.games.catalog,
        libraryLink: config.games.libraryLink,
        logger: deps.logger
      }),
      { category: 'game', provider: 'retroarch' }
    );
  }

  return { registry, savedQueryService, queryReading, sequenceStore };
}
