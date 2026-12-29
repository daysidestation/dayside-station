import { pinnedMediaResource } from '#system/http/streamFile.mjs';
import { clipId } from '../domain/Program.mjs';
import { IClipCatalog } from '../application/ports/IClipCatalog.mjs';

// The catalog owns search exclusions, private paths and item metadata.
// Only dereference IDs returned by the scoped query, even on exact lookup.
class ClipCatalog extends IClipCatalog {
  constructor(deps) {
    super();
    this.deps = deps;
  }

  search(identity, text, exact) {
    const { contentQueryService, contentCatalog, withCatalog, classifyClip, ancestorLabels } = this.deps;
    return withCatalog(identity, async () => {
      const { items } = await contentQueryService.search({ text, source: 'local', take: 50 });
      const results = [];
      for (const { id } of items) {
        if (!clipId(id) || (exact && id !== exact)) continue;
        const localId = id.slice('files:'.length);
        const item = await contentCatalog.getItem({ source: 'files', localId });
        if (item?.id !== id || item.mediaType !== 'video') continue;
        const { filePath, mimeType } = item.metadata ?? {};
        if (!filePath || !mimeType?.startsWith('video/')) continue;
        const ancestors = classifyClip && await ancestorLabels?.(item);
        const labels = [item.labels, item.metadata?.labels, item.metadata?.inheritedLabels,
          item.metadata?.parentLabels, item.metadata?.grandparentLabels, ancestors].filter(Array.isArray).flat();
        const policy = classifyClip?.(labels);
        if (policy?.restricted) continue;
        let media;
        try { media = pinnedMediaResource(filePath, { id, mimeType }); } catch { continue; }
        results.push({ id, title: localId.slice('video/clips/'.length), revision: media.revision,
          ...(policy?.study && { study: true }), ...(policy?.captureDisabled && { captureDisabled: true }),
          duration: item.duration ?? null, ...(exact && { media }) });
        if (exact || results.length >= 20) break;
      }
      return results;
    });
  }
}

export const clipCatalog = deps => new ClipCatalog(deps);
