import { modules, resolveModule } from './registry.mjs';

export function negotiate(doc, surface, registry = modules) {
  return doc.beats.map((beat, index) => {
    const descriptor = resolveModule(beat.use, beat.with, registry);
    const result = (status, reason) => ({ beatId: beat.id, index, status, reason });
    if (!descriptor) return result('blocked', 'module');
    if (!(surface.width >= (descriptor.minWidth ?? 1))) return result('blocked', 'size');
    if (descriptor.input && !surface.inputs?.includes(descriptor.input)) return result('blocked', 'input');
    if (beat.response === 'each' && !(surface.simultaneous >= Math.max(2, surface.audienceSize ?? 2))) return result('blocked', 'simultaneous');
    if (descriptor.audio && !surface.audio) {
      const alternative = beat.with?.[descriptor.fallbackField];
      if (typeof alternative === 'string' && alternative.trim()) return result('fallback', descriptor.fallbackField);
      return result('blocked', 'audio');
    }
    return result('supported', null);
  });
}
