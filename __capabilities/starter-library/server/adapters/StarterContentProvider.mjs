import { ListableItem, PlayableItem, ReadableItem, wholeMediaTimeline, wholeMediaContentTimeline } from '../../../content-catalog/server/items.mjs';
import { imageAsset, primaryAsset, thumbnailAsset } from '../domain/StarterCatalog.mjs';

const source = 'starter';
const containers = new Set(['series', 'show', 'season', 'album', 'library']);
const parentOf = item => item.libraryId ?? item.metadata.seasonId ?? item.metadata.albumId ?? item.metadata.showId;
const orderByIndex = (left, right) =>
  (left.metadata.index ?? Number.MAX_SAFE_INTEGER) - (right.metadata.index ?? Number.MAX_SAFE_INTEGER)
  || left.id.localeCompare(right.id);

// Only verified, currently available member metadata may stand in for a missing album.
// No data from the unavailable album (including its art or credits) is reused.
function withAvailableAlbums(items) {
  const result = [...items];
  const groups = new Map();
  for (const item of items) {
    if (!item.metadata.albumId || !item.metadata.album) continue;
    const photo = item.kind === 'photo' && imageAsset(item.assets);
    const track = item.kind === 'track' && primaryAsset(item.assets)?.mime.startsWith('audio/');
    if (!photo && !track) continue;
    const group = groups.get(item.metadata.albumId) ?? [];
    group.push(item); groups.set(item.metadata.albumId, group);
  }
  for (const [id, tracks] of groups) {
    if (items.some(item => item.id === id)) continue;
    const first = tracks[0];
    // A photo album has no separately licensed cover. Derive its identity
    // only from the currently visible photos of one installed edition.
    if (first.kind === 'photo') {
      const itemId = id.slice('starter:'.length);
      if (!/^starter:album-[a-z0-9_-]+$/.test(id) || items.some(row => row.itemId === itemId)) continue;
      if (items.some(row => parentOf(row) === id && (row.kind !== 'photo'
        || row.packId !== first.packId || row.version !== first.version
        || row.metadata.album !== first.metadata.album))) continue;
      const cover = tracks.slice().sort(orderByIndex)[0];
      result.push({ id, itemId, kind: 'album', packId: first.packId, version: first.version,
        libraryId: 'starter:photos', childCount: tracks.length,
        metadata: { title: first.metadata.album, parentTitle: 'Photos', libraryKind: 'photos', childCount: tracks.length, leafCount: tracks.length },
        assets: cover.assets, credits: cover.credits });
      continue;
    }
    if (!first.albumItemId || tracks.some(track => track.packId !== first.packId
      || track.version !== first.version || track.albumItemId !== first.albumItemId)) continue;
    // A live item already claiming either identifier makes this identity ambiguous.
    if (items.some(item => item.id === 'starter:' + first.albumItemId || item.itemId === first.albumItemId)) continue;
    result.push({ id, itemId: first.albumItemId, kind: 'album', packId: first.packId, version: first.version,
      metadata: { title: first.metadata.album, artist: first.metadata.artist }, assets: [], credits: [] });
  }
  const albums = result.filter(row => row.libraryId === 'starter:photos');
  if (albums.length && !items.some(row => row.id === 'starter:photos' || row.itemId === 'photos')) {
    result.push({ id: 'starter:photos', itemId: 'photos', kind: 'library', childCount: albums.length,
      metadata: { title: 'Photos', libraryKind: 'photos' }, assets: [], credits: [] });
  }
  return result;
}

function includeAlbumArt(item, all) {
  if (item.kind !== 'track' || imageAsset(item.assets)) return item;
  const album = all.find(row => row.kind === 'album' && row.id === item.metadata.albumId
    && row.packId === item.packId && row.version === item.version);
  const cover = album && imageAsset(album.assets);
  if (!cover) return item;
  const byId = new Map(album.assets.map(asset => [asset.id, asset]));
  const included = new Set();
  function visit(asset) {
    if (!asset || included.has(asset.id)) return;
    included.add(asset.id);
    for (const id of asset.children) visit(byId.get(id));
  }
  visit(cover);
  return { ...item, assets: [...item.assets, cover], credits: [...item.credits, ...album.credits.filter(credit => included.has(credit.assetId))] };
}

function asSourceItem(item) {
  if (!item) return null;
  const image = imageAsset(item.assets);
  const playable = item.kind === 'photo' ? image : primaryAsset(item.assets);
  const { title, description, duration, showId, showTitle, seasonTitle } = item.metadata;
  const metadata = {
    ...item.metadata, type: item.kind, ...(['episode', 'track'].includes(item.kind) && { itemIndex: item.metadata.index }), parentId: parentOf(item), grandparentId: showId,
    parentTitle: seasonTitle ?? item.metadata.parentTitle ?? item.metadata.album, grandparentTitle: showTitle,
    assets: item.assets, credits: item.credits, packId: item.packId, version: item.version,
  };
  const base = {
    id: item.id, source, title, subtitle: item.metadata.subtitle, description,
    type: item.kind, thumbnail: thumbnailAsset(item.assets)?.url, imageUrl: image?.url, metadata,
  };
  if (item.kind === 'book' && item.manifestUrl) return new ReadableItem({
    ...base, contentType: 'paged', format: 'images', totalPages: item.metadata.totalPages,
    manifestUrl: item.manifestUrl, resumable: false,
    metadata: { ...metadata, contentFormat: 'readable_paged' },
    actions: { play: { contentId: item.id } },
  });
  if (playable && !containers.has(item.kind)) {
    const result = new PlayableItem({
      ...base, mediaUrl: playable.url, mediaType: playable.mime.split('/')[0], duration,
      resumable: item.kind !== 'photo', fileVersion: playable.sha256,
    });
    const contentTimeline = wholeMediaContentTimeline(result);
    if (contentTimeline) result.contentTimeline = contentTimeline;
    return result;
  }
  return new ListableItem({
    ...base, childCount: item.childCount, itemType: containers.has(item.kind) ? 'container' : 'leaf',
    imageUrl: image?.url, mediaType: image ? 'image' : null,
  });
}

/** Native registry adapter. All reads pass through the installed-library port. */
export class StarterContentProvider {
  source = source;
  prefixes = [{ prefix: source }];
  reportsMissing = true;

  constructor(installedLibrary) {
    this.installedLibrary = installedLibrary;
  }

  async getItem(id) {
    if (typeof id !== 'string') return null;
    const resolved = await this.installedLibrary.resolveItem(id);
    if (resolved && resolved.kind !== 'track') return asSourceItem(resolved);
    const all = withAvailableAlbums(await this.installedLibrary.listInstalledItems());
    const qualified = id.startsWith('starter:') ? id : 'starter:' + id;
    const item = all.find(row => [row.id, 'starter:' + row.itemId].includes(qualified));
    return asSourceItem(item && includeAlbumArt(item, all));
  }

  async getList(input = '') {
    const id = typeof input === 'string' ? input : input?.from;
    if (typeof id !== 'string') return [];
    const all = withAvailableAlbums(await this.installedLibrary.listInstalledItems());
    if (!id || id === 'starter:' || typeof id !== 'string') return all.map(item => asSourceItem(includeAlbumArt(item, all)));
    const qualified = id.startsWith('starter:') ? id : 'starter:' + id;
    const parent = all.find(item => [item.id, 'starter:' + item.itemId].includes(qualified));
    if (!parent || !containers.has(parent.kind)) return [];
    return all.filter(item => parentOf(item) === parent.id).sort(orderByIndex).map(item => asSourceItem(includeAlbumArt(item, all)));
  }

  async resolvePlayables(id) {
    const all = withAvailableAlbums(await this.installedLibrary.listInstalledItems());
    const qualified = id.startsWith('starter:') ? id : 'starter:' + id;
    const root = all.find(item => [item.id, 'starter:' + item.itemId].includes(qualified));
    if (!root) return [];
    const children = new Map();
    for (const row of all) {
      const parent = parentOf(row);
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(row);
    }
    const seen = new Set();
    function visit(row) {
      if (seen.has(row.id)) return [];
      seen.add(row.id);
      if (containers.has(row.kind)) return (children.get(row.id) ?? []).sort(orderByIndex).flatMap(visit);
      const item = asSourceItem(includeAlbumArt(row, all));
      return item.mediaUrl || item.manifestUrl ? [item] : [];
    }
    const playables = visit(root);
    if (root.kind === 'album') return Object.assign(playables, { preserveOrder: true });
    // A series plays in order from the first unfinished episode, like any other ordered work.
    return containers.has(root.kind) ? Object.assign(playables, { orderedWork: true }) : playables;
  }

  getSearchCapabilities() {
    return { canonical: ['text', 'mediaType', 'skip', 'take'], specific: [] };
  }

  async search({ text = '', mediaType, skip = 0, take = 50 } = {}) {
    const query = text.trim().toLowerCase();
    const all = withAvailableAlbums(await this.installedLibrary.listInstalledItems());
    const items = all.map(item => asSourceItem(includeAlbumArt(item, all))).filter(item =>
      (!mediaType || item.mediaType === mediaType)
      && (!query || [item.title, item.description, item.metadata.creator, item.metadata.artist, item.id]
        .some(value => value?.toLowerCase().includes(query))));
    return { items: items.slice(skip, skip + take), total: items.length };
  }

  describePlayback(item) { return wholeMediaTimeline(item); }

  async mintStream(id, { quality } = {}) {
    const item = await this.getItem(id);
    if (!item?.mediaUrl || (quality === 'audio' && item.mediaType !== 'audio')) return { kind: 'not_found' };
    return { kind: 'found', url: item.mediaUrl, deliveredQuality: 'source' };
  }
}
