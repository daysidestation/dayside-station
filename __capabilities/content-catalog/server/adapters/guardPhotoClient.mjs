const lists = new Set(['getAlbumAssets', 'getPersonAssets', 'searchByLocation', 'smartSearch', 'getMapMarkers', 'getTagAssets']);

/**
 * A photo client that keeps the current caller's content limits. For a feature
 * that reads photos directly instead of through the content registry: the
 * registered photo source makes the decision, so both give the same answer.
 * Work outside a request, such as a scheduled job, has no caller and no limit.
 */
export function guardPhotoClient(client, { registry, source = 'immich', current }) {
  const permitted = async (assets, access) => {
    const photos = registry?.get(source);
    return photos?.permittedContent ? photos.permittedContent(assets, access) : [];
  };
  return new Proxy(client, {
    get(target, key) {
      const value = Reflect.get(target, key, target);
      if (typeof value !== 'function' || key === 'constructor') return value;
      return (...args) => {
        const result = value.apply(target, args), access = current();
        if (!access) return result;
        if (lists.has(key)) return Promise.resolve(result).then(found => (Array.isArray(found) ? permitted(found, access) : found));
        if (key === 'searchMetadata') return Promise.resolve(result).then(async found => {
          const items = await permitted(found.items ?? [], access);
          return { ...found, items, total: items.length };
        });
        if (key === 'getAlbum') return Promise.resolve(result).then(async album => (Array.isArray(album?.assets)
          ? { ...album, assets: await permitted(album.assets, access) } : album));
        if (key === 'getAsset') return Promise.resolve(result).then(async asset => {
          if (asset && (await permitted([asset], access)).length) return asset;
          throw Object.assign(new Error('Photo not found'), { response: { status: 404 } });
        });
        return result;
      };
    },
  });
}
