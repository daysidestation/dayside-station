import { isId, isSha256, isStarterAlias, packKey, primaryAsset } from '../domain/StarterCatalog.mjs';
import { readBookEdition } from './BookManifest.mjs';

const qualified = id => id.startsWith('starter:') ? id : 'starter:' + id;
const itemIdentifiers = item => [...new Set([item.alias, qualified(item.id)].filter(Boolean))];
const assetUrl = ({ id, sha256 }) => '/api/v1/starter-library/assets/' + id + '/' + sha256;

function publicAsset(asset) {
  const { id, editionId, mime, sha256, children, role, label, language } = asset;
  return {
    id, editionId, mime, sha256, children: [...children], url: assetUrl(asset),
    ...(role && { role }), ...(label && { label }), ...(language && { language }),
  };
}

function claim(map, id, value) {
  map.set(id, map.has(id) ? null : value);
}

/** Point-of-use projection of confirmed installations and current station review. */
export function createInstalledLibrary({ store, policy, openInstalledRelease, digestPack, supportsReader, subscribe }) {
  function binding(ref) {
    try {
      const release = openInstalledRelease(store.readRelease(ref));
      if (!release) return null;
      const manifest = new Map(release.readPinnedCatalog().packs.map(pack => [packKey(pack.id, pack.version), pack]));
      const pack = manifest.get(packKey(ref.packId, ref.version));
      if (!pack || digestPack(pack) !== ref.manifest) return null;
      const dependencies = new Map(pack.requires.map(({ packId, version }) => [
        packId, digestPack(manifest.get(packKey(packId, version))),
      ]));
      return { pack, ref, release, dependencies };
    } catch {
      return null;
    }
  }

  function snapshot() {
    const index = store.readIndex();
    const review = policy();
    const packs = new Map();
    const checkedResources = new Set();
    const items = new Map();
    const assets = new Map();
    const isCurrent = () => {
      try { if (review !== policy() || index.identity !== store.readIndex().identity) return false;
        for (const resource of checkedResources) resource.assertAvailable();
        return true; }
      catch { return false; }
    };
    if (review) for (const ref of index.active.values()) {
      const entry = binding(ref);
      if (!entry) continue;
      packs.set(ref.packId, entry);
      for (const item of entry.pack.items) {
        const row = { item, entry };
        for (const id of itemIdentifiers(item)) claim(items, id, row);
        for (const asset of item.assets) claim(assets, asset.id, { ...row, asset });
      }
    }
    return { index, review, packs, items, assets, isCurrent, checkedResources };
  }

  async function fresh(read, fallback, strict = false) {
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const state = snapshot();
        const result = await read(state);
        if (state.isCurrent()) return result;
      }
    } catch (error) {
      if (strict) throw error;
      // An unreadable pointer, proof, or policy holds the installed library closed.
    }
    return fallback;
  }

  async function verifyItem({ entry, item }, state) {
    if (!supportsReader(item.reader, item.readerVersion)
      || itemIdentifiers(item).some(id => !state.items.get(id))
      || item.assets.some(asset => !state.assets.get(asset.id)
        || !entry.release.verifyInstalledAsset(asset.id, asset.sha256).allowed)) return null;
    try {
      const resources = new Map();
      for (const asset of item.assets) resources.set(asset.id, await store.readAsset(entry.ref, entry.pack, asset));
      const credits = new Map();
      for (const asset of item.assets) {
        for (const record of entry.release.readInstalledCredits(asset.id)) credits.set(record.assetId, record);
      }
      if (!credits.size) return null;
      const records = [...credits.values()];
      const book = item.reader === 'books';
      const bookManifest = book ? await readBookEdition(item, resources) : null;
      if (book && !bookManifest) return null;
      for (const resource of resources.values()) state.checkedResources.add(resource);
      return { resources, credits: records, bookManifest };
    } catch {
      return null;
    }
  }

  function gate(state) {
    const dependencies = new Map();
    const itemChecks = new Map();
    const verify = row => {
      if (!itemChecks.has(row.item)) itemChecks.set(row.item, verifyItem(row, state));
      return itemChecks.get(row.item);
    };
    async function active(entry, ancestry = new Set()) {
      if (state.index.disabled.has(entry.ref.packId) || ancestry.has(entry.ref.packId)) return false;
      const parents = new Set(ancestry).add(entry.ref.packId);
      for (const { packId, version } of entry.pack.requires) {
        const dependency = state.packs.get(packId);
        if (dependency?.ref.version !== version || dependency.ref.manifest !== entry.dependencies.get(packId)
          || parents.has(packId)) return false;
        // Store only completed decisions. A cycle involving separately pinned releases
        // must never await an in-flight decision that needs itself.
        if (!dependencies.has(packId)) {
          const ready = await active(dependency, parents) && await allItems(dependency);
          dependencies.set(packId, ready);
        }
        if (!dependencies.get(packId)) return false;
      }
      return true;
    }
    async function allItems(entry) {
      for (const item of entry.pack.items) if (!await verify({ entry, item })) return false;
      return true;
    }
    return async row => row && await active(row.entry) ? verify(row) : null;
  }

  function publicItem({ item, entry }, checked, state) {
    const { id, kind, reader, readerVersion } = item;
    const assets = item.assets.filter(asset => asset.role !== 'answer-key').map(publicAsset);
    const credit = checked.credits.find(record => record.assetId === primaryAsset(assets)?.id) ?? checked.credits[0];
    // Identity only: the signed parent and both of its identifiers must be unique
    // in the current installed index. No unavailable parent metadata is projected.
    const parent = item.kind === 'track' && item.metadata?.albumId ? state.items.get(item.metadata.albumId) : null;
    const albumItemId = parent?.entry === entry && parent.item.kind === 'album'
      && itemIdentifiers(parent.item).every(id => state.items.get(id) === parent) ? parent.item.id : null;
    const publicId = item.alias ?? qualified(id);
    const { bookManifest } = checked;
    return {
      id: publicId, itemId: id, packId: entry.pack.id, version: entry.pack.version,
      kind, reader, readerVersion,
      ...(albumItemId && { albumItemId }),
      ...(bookManifest && {
        manifestUrl: '/api/v1/starter-library/books/' + entry.ref.manifest + '/' + encodeURIComponent(publicId),
      }),
      metadata: { title: bookManifest?.title ?? credit.title ?? id, ...item.metadata },
      assets, credits: checked.credits,
    };
  }

  const findRow = (state, id) => typeof id === 'string' && isStarterAlias(qualified(id))
    ? state.items.get(qualified(id)) : null;

  function guardedResource(resource, state) {
    const assertAvailable = () => {
      if (!state.isCurrent()) throw Object.assign(new Error('Starter Library asset unavailable'), { code: 'starter_asset_unavailable' });
      resource.assertAvailable();
    };
    return Object.freeze({
      assertAvailable,
      size: resource.size,
      mimeType: resource.mimeType,
      open(options) {
        assertAvailable();
        return resource.open(options);
      },
    });
  }

  return Object.freeze({
    subscribe,
    async resolveItem(id) {
      return fresh(async state => {
        const row = findRow(state, id);
        const checked = await gate(state)(row);
        return checked ? publicItem(row, checked, state) : null;
      }, null);
    },
    async readBookManifest(id, digest) {
      if (digest !== undefined && !isSha256(digest)) return null;
      return fresh(async state => {
        const row = findRow(state, id);
        if (row?.item.reader !== 'books' || (digest !== undefined && digest !== row.entry.ref.manifest)) return null;
        const checked = await gate(state)(row);
        const book = checked?.bookManifest;
        if (!book) return null;
        return {
          ...book, credits: checked.credits,
          pages: book.pages.map(({ image, ...page }) => ({ ...page, url: assetUrl(image) })),
        };
      }, null);
    },
    async listInstalledItems(kind) {
      return fresh(async state => {
        const project = gate(state);
        const results = [];
        for (const row of new Set(state.items.values())) {
          if (!row || (kind && row.item.kind !== kind)) continue;
          const checked = await project(row);
          if (checked) results.push(publicItem(row, checked, state));
        }
        return results;
      }, []);
    },
    async readAsset(id, sha256) {
      if (!isId(id) || (sha256 !== undefined && !isSha256(sha256))) return null;
      return fresh(async state => {
        const row = state.assets.get(id);
        if (!row || row.asset.role === 'answer-key' || (sha256 ? row.asset.sha256 !== sha256 : !state.review.isSingleAssetDigest(id, row.asset.sha256))) return null;
        const checked = await gate(state)(row);
        return checked ? guardedResource(checked.resources.get(id), state) : null;
      }, null);
    },
    async readItemAsset(id, select) {
      return fresh(async state => {
        const row = findRow(state, id);
        if (!row) return null;
        const asset = select(row.item.assets);
        if (!asset) return null;
        const checked = await gate(state)(row);
        return checked ? guardedResource(checked.resources.get(asset.id), state) : null;
      }, null);
    },
    async readPackState(packId) {
      const absent = { activeVersion: null, installedVersion: null, disabled: false };
      return fresh(async state => {
        const ref = state.index.active.get(packId);
        if (!ref) return absent;
        const disabled = state.index.disabled.has(packId);
        const entry = state.packs.get(packId);
        const project = gate(state);
        let activeVersion = null;
        if (!disabled && entry) for (const item of entry.pack.items) {
          if (await project({ entry, item })) {
            activeVersion = ref.version;
            break;
          }
        }
        return { activeVersion, installedVersion: ref.version, disabled };
      }, absent, true);
    },
  });
}
