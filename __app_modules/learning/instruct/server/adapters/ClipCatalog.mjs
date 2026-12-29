import { fingerprint } from '#system/utils/canonicalJson.mjs';
import { clipId } from '../domain/Program.mjs';

// The catalog owns search exclusions, private paths and item metadata.
// Only dereference IDs returned by the scoped query, even on exact lookup.
export function clipCatalog({ contentQueryService, contentCatalog, withCatalog }) {
  return {
    search(identity, text, exact) {
      return withCatalog(identity, async () => {
        const { items } = await contentQueryService.search({ text, source: 'local', take: 50 });
        const results = [];
        for (const { id } of items) {
          if (!clipId(id) || (exact && id !== exact)) continue;
          const localId = id.slice('files:'.length);
          const item = await contentCatalog.getItem({ source: 'files', localId });
          if (item?.id !== id || item.mediaType !== 'video') continue;
          const { fileSize, modifiedMs } = item.metadata ?? {};
          if (!Number.isFinite(fileSize) || !Number.isFinite(modifiedMs)) continue;
          const revision = fingerprint([id, fileSize, modifiedMs]);
          results.push({ id, title: localId.slice('video/clips/'.length), revision, duration: item.duration ?? null });
          if (exact || results.length >= 20) break;
        }
        return results;
      });
    },
  };
}
