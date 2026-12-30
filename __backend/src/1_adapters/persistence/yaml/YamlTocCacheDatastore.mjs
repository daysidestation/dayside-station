// __backend/src/1_adapters/persistence/yaml/YamlTocCacheDatastore.mjs

import { ITocCacheDatastore } from "../../../../../__app_modules/media/media-library/server/application/agents/paged-media-toc/ports/ITocCacheDatastore.mjs";

/**
 * YamlTocCacheDatastore — YAML-backed persistence for TOC cache.
 *
 * Cache path: content/komga/toc/{bookId}.yml (LLM/vision-extracted, not a
 * disposable cache — lives beside the content it indexes)
 * Config path: content/lists/queries/komga (not household-scoped)
 *
 * @module adapters/persistence/yaml/YamlTocCacheDatastore
 */
export class YamlTocCacheDatastore extends ITocCacheDatastore {
  #dataService;
  #configService;

  constructor({ dataService, configService }) {
    super();
    if (!dataService) throw new Error('YamlTocCacheDatastore requires dataService');
    this.#dataService = dataService;
    this.#configService = configService;
  }

  #cachePath(bookId) {
    if (!/^[a-zA-Z0-9_-]+$/.test(bookId)) throw new Error('Invalid book id');
    const source = /^cbz-[a-f0-9]{64}$/.test(bookId) ? 'files' : 'komga';
    return source + '/toc/' + bookId + '.yml';
  }

  readCache(bookId) {
    return this.#dataService.content.read(this.#cachePath(bookId));
  }

  writeCache(bookId, tocData) {
    this.#dataService.content.write(this.#cachePath(bookId), tocData);
  }

  localSeries() {
    const configured = this.#dataService.content?.read?.('lists/queries/cbz')?.params?.series;
    return Array.isArray(configured) ? configured.filter(s => typeof s?.id === 'string' && s.id.startsWith('files:')) : [];
  }

  readQueryConfig() {
    const local = this.localSeries();
    const remote = this.#remoteQuery();
    if (!local.length) return remote;
    return { ...remote, params: { ...remote?.params, series: [...(remote?.params?.series ?? []), ...local] } };
  }

  #remoteQuery() {
    const username = this.#configService?.getHeadOfHousehold?.();
    if (username) {
      const userConfig = this.#dataService.user.read('config/queries/komga', username);
      if (userConfig) return userConfig;
    }
    return this.#dataService.content.read('lists/queries/komga');
  }
}
