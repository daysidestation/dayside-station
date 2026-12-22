import { join } from 'node:path';
import express from 'express';
import { createApiRouter } from '#api/v1/routers/api.mjs';
import { createContentRegistry } from '#composition/contentRegistry.mjs';
import { createApiRouters } from '#composition/modules/contentApi.mjs';
import { YamlMediaProgressMemory } from '../../../__capabilities/playback/server/adapters/persistence/YamlMediaProgressMemory.mjs';

const logger = { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } };

/** The real content routes over one installed library. */
export function readerApplication({ runtime, configService, mediaRoot, dataRoot }) {
  const { registry } = createContentRegistry({
    mediaBasePath: mediaRoot, dataPath: dataRoot, listDataPath: dataRoot, starterLibrary: runtime.installedLibrary,
  }, { logger });
  const { routers } = createApiRouters({
    registry, dataPath: dataRoot, mediaBasePath: mediaRoot, configService,
    menuMemoryRepository: { load: () => ({}), save: () => {} },
    mediaProgressMemory: new YamlMediaProgressMemory({ basePath: join(dataRoot, 'progress') }),
    starterAssetAliases: runtime.starterAssetAliases, logger,
  });
  return express().use(express.json()).use('/api/v1', createApiRouter({
    safeConfig: {}, logger,
    routers: { ...routers, starterLibrary: runtime.starterLibraryRouter, canvas: runtime.starterAssetAliases.canvas },
  }));
}
