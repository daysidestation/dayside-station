/**
 * @typedef {{id:string, editionId:string, path:string, bytes:number, sha256:string,
 *   mime:string, children:string[], role?:string, label?:string, language?:string}} CatalogAsset
 * @typedef {{id:string, kind:string, reader:string, readerVersion:string, alias?:string, metadata?:object, assets:CatalogAsset[]}} CatalogItem
 * @typedef {{id:string, version:string, category:string, bytes:number, items:CatalogItem[],
 *   requires:{packId:string, version:string}[]}} CatalogPack
 * @typedef {{schemaVersion:1, catalogVersion:number, reviewSequence:number,
 *   reviewSha256:string, packs:CatalogPack[]}} CatalogV1
 */

const ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MIME = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/;
const PATH_SEGMENT = /^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/;
const RESERVED_PATH_SEGMENT = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

const matches = (pattern, value) => typeof value === 'string' && value === value.trim() && pattern.test(value);
export const isId = value => matches(ID, value);
export function isStarterAlias(value) {
  return typeof value === 'string' && value.length <= 255 && value.startsWith('starter:')
    && value.slice('starter:'.length).split('/').every(isId);
}

const textMetadata = new Set([
  'title', 'subtitle', 'creator', 'artist', 'album', 'description', 'showTitle', 'seasonTitle',
]);
const idMetadata = new Set(['showId', 'seasonId', 'albumId']);
const numberMetadata = new Set(['index', 'parentIndex', 'year', 'duration', 'totalPages']);
const boundedText = (value, limit) => typeof value === 'string' && value.trim().length > 0
  && value.length <= limit && !/[\p{Cc}]/u.test(value);

function validMetadata(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.entries(value).every(([key, entry]) => {
      if (textMetadata.has(key)) return boundedText(entry, key === 'description' ? 4096 : 256);
      if (idMetadata.has(key)) return isStarterAlias(entry);
      if (numberMetadata.has(key)) return key === 'duration'
        ? Number.isFinite(entry) && entry >= 0 && entry <= Number.MAX_SAFE_INTEGER : isCount(entry);
      return false;
    });
}

export const isSha256 = value => matches(SHA256, value);
const isCount = value => Number.isSafeInteger(value) && value >= 0;
export const isAssetPath = value => typeof value === 'string' && value.split('/').every(segment =>
  matches(PATH_SEGMENT, segment) && !segment.endsWith('.') && !RESERVED_PATH_SEGMENT.test(segment));

// A logical object key. No drive letters, host separators, symlinks or URL escapes.
// All allowed characters are URL-safe, including each slash between segments.
export function artifactKey(pack, asset) {
  if (!isId(pack?.id) || !isId(pack.version) || !isAssetPath(asset?.path)
    || !isAssetPath(pack.id) || !isAssetPath(pack.version)) invalid('Invalid artifact reference', 'unsafe_path');
  return [pack.id, pack.version, asset.path].join('/');
}

function invalid(message, code = 'invalid_catalog') {
  throw Object.assign(new Error(message), { code });
}

function addUnique(index, key, value) {
  if (index.has(key)) invalid('Starter Library catalog has a duplicate ID', 'duplicate_catalog_id');
  index.set(key, value);
}

export function freezeCatalog(value) {
  if (value !== null && typeof value === 'object') {
    for (const entry of Object.values(value)) freezeCatalog(entry);
    Object.freeze(value);
  }
  return value;
}

export const packKey = (packId, version) => packId + '@' + version;

const selectionError = code => Object.assign(new Error('Starter Library selection declined'), { code });

/** Resolve exact versions, with dependencies before the packs that require them. */
export function resolvePackClosure(catalog, targets) {
  if (!catalog.catalogVersion) throw selectionError('catalog_unavailable');
  const index = new Map(catalog.packs.map(pack => [packKey(pack.id, pack.version), pack]));
  const selected = new Map();
  const ordered = [];
  const pending = [...targets].reverse().map(({ packId, version }) => ({
    pack: index.get(packKey(packId, version)), ready: false,
  }));
  while (pending.length) {
    const { pack, ready } = pending.pop();
    if (ready) {
      ordered.push(pack);
      continue;
    }
    if (!pack) throw selectionError('pack_unavailable');
    const chosen = selected.get(pack.id);
    if (chosen && chosen.version !== pack.version) throw selectionError('dependency_conflict');
    if (chosen) continue;
    selected.set(pack.id, pack);
    pending.push({ pack, ready: true });
    for (const requirement of [...pack.requires].reverse()) {
      pending.push({ pack: index.get(packKey(requirement.packId, requirement.version)), ready: false });
    }
  }
  return ordered;
}

/** Returns entries with children before parents. Also rejects missing references and cycles. */
function dependencyOrder(entries, references) {
  const dependents = new Map(Array.from(entries.keys(), id => [id, []]));
  const remaining = new Map();
  const ready = [];
  for (const [id, entry] of entries) {
    const children = references(entry);
    if (new Set(children).size !== children.length) invalid('Starter Library catalog repeats a dependency');
    remaining.set(id, children.length);
    if (!children.length) ready.push(id);
    for (const child of children) {
      if (!entries.has(child)) invalid('Starter Library catalog references an unknown dependency');
      dependents.get(child).push(id);
    }
  }

  for (let position = 0; position < ready.length; position += 1) {
    for (const parent of dependents.get(ready[position])) {
      const count = remaining.get(parent) - 1;
      remaining.set(parent, count);
      if (!count) ready.push(parent);
    }
  }
  if (ready.length !== entries.size) invalid('Starter Library catalog has a dependency cycle');
  return ready.map(id => entries.get(id));
}

/** Validates the manifest after signature verification. IDs identify a single entry per release. */
export function indexStarterCatalog(catalog) {
  if (catalog?.schemaVersion !== 1 || !isCount(catalog.catalogVersion) || catalog.catalogVersion === 0
    || !isCount(catalog.reviewSequence) || !isSha256(catalog.reviewSha256) || !Array.isArray(catalog.packs)) {
    invalid('Invalid Starter Library catalog header');
  }
  const packs = new Map();
  const items = new Map();
  const aliases = new Map();
  const assets = new Map();
  const assetOrder = [];
  const assetPackKeys = new Map();

  for (const pack of catalog.packs) {
    if (pack?.releaseStatus === 'pending-rights') invalid('Starter Library pack rights are pending');
    if (!isId(pack?.id) || !isId(pack.version) || !isId(pack.category) || !isCount(pack.bytes)
      || !Array.isArray(pack.items) || !pack.items.length || !Array.isArray(pack.requires)
      || pack.requires.some(dep => !isId(dep?.packId) || !isId(dep?.version))) {
      invalid('Invalid Starter Library pack');
    }
    const key = packKey(pack.id, pack.version);
    addUnique(packs, key, pack);
    const paths = new Set();
    let bytes = 0;
    for (const item of pack.items) {
      if (!isId(item?.id) || !isId(item.kind) || !isId(item.reader) || !isId(item.readerVersion)
        || (item.alias !== undefined && !isStarterAlias(item.alias))
        || (item.metadata !== undefined && !validMetadata(item.metadata))
        || !Array.isArray(item.assets) || !item.assets.length) {
        invalid('Invalid Starter Library item');
      }
      addUnique(items, item.id, item);
      for (const alias of new Set([item.alias, 'starter:' + item.id])) {
        if (alias) addUnique(aliases, alias, item);
      }
      const children = new Map();
      for (const asset of item.assets) {
        if (!isId(asset?.id) || !isId(asset.editionId) || !isAssetPath(asset.path) || !isCount(asset.bytes)
          || !isSha256(asset.sha256) || !matches(MIME, asset.mime) || !Array.isArray(asset.children)
          || !asset.children.every(isId)
          || (asset.role !== undefined && !isId(asset.role))
          || (asset.label !== undefined && !boundedText(asset.label, 256))
          || (asset.language !== undefined && !matches(/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8}){0,5}$/, asset.language))) {
          invalid('Invalid Starter Library asset');
        }
        addUnique(assets, asset.id, asset);
        assetPackKeys.set(asset.id, key);
        const path = asset.path.toLowerCase();
        if (paths.has(path)) invalid('Starter Library pack has a duplicate asset path');
        paths.add(path);
        children.set(asset.id, asset);
        bytes += asset.bytes;
      }
      for (const asset of dependencyOrder(children, asset => asset.children)) assetOrder.push(asset);
    }

    for (const path of paths) {
      const segments = path.split('/');
      segments.pop();
      while (segments.length) {
        if (paths.has(segments.join('/'))) invalid('Starter Library asset path is also a directory');
        segments.pop();
      }
    }
    if (bytes !== pack.bytes) invalid('Starter Library pack byte count does not match its assets');
  }
  const packOrder = dependencyOrder(packs, pack => pack.requires.map(dep => packKey(dep.packId, dep.version)));
  return { catalog: freezeCatalog(catalog), assets, assetOrder, assetPackKeys, packOrder };
}

export function primaryAsset(assets) {
  const playable = assets.filter(asset => /^(audio|video)\//.test(asset.mime));
  return playable.find(asset => ['primary', 'video', 'audio'].includes(asset.role))
    ?? playable.find(asset => !asset.role) ?? null;
}

export function imageAsset(assets) {
  const images = assets.filter(asset => asset.mime.startsWith('image/'));
  return images.find(asset => asset.role === 'poster') ?? images.find(asset => asset.role === 'artwork')
    ?? images.find(asset => asset.role === 'cover') ?? images.find(asset => !asset.role)
    ?? images.find(asset => asset.role === 'thumbnail') ?? null;
}

export function thumbnailAsset(assets) {
  return assets.find(asset => asset.role === 'thumbnail' && asset.mime.startsWith('image/')) ?? imageAsset(assets);
}
