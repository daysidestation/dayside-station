import { modules, resolveModule } from './registry.mjs';

export function negotiate(doc, surface, registry = modules) {
  return negotiateRequirements(presentationRequirements(doc, registry), surface, registry);
}

// Only metadata crosses the room boundary. Future text, media and keys stay private.
export function presentationRequirements(doc, registry = modules) {
  return doc.beats.map((beat) => {
    const descriptor = resolveModule(beat.use, beat.with, registry);
    const field = descriptor?.fallbackField;
    const alternative = field && beat.with?.[field];
    return {
      id: beat.id,
      use: beat.use,
      response: beat.response ?? 'none',
      ...(!descriptor && { invalid: true }),
      ...(typeof alternative === 'string' && alternative.trim() && { fallback: field }),
    };
  });
}

export function negotiateRequirements(requirements, surface, registry = modules) {
  return requirements.map((beat, index) => {
    const descriptor = !beat.invalid && Object.hasOwn(registry, beat.use) && registry[beat.use];
    const result = (status, reason) => ({ beatId: beat.id, index, status, reason });
    if (!descriptor) return result('blocked', 'module');
    if (!(surface.width >= (descriptor.minWidth ?? 1))) return result('blocked', 'size');
    if (descriptor.input && !surface.inputs?.includes(descriptor.input)) return result('blocked', 'input');
    if (beat.response === 'one' && !(surface.simultaneous >= 1)) return result('blocked', 'simultaneous');
    if (beat.response === 'each' && !(surface.simultaneous >= (surface.audienceSize ?? 2)))
      return result('blocked', 'simultaneous');
    if (descriptor.audio && !surface.audio) {
      if (beat.fallback && beat.fallback === descriptor.fallbackField)
        return result('fallback', beat.fallback);
      return result('blocked', 'audio');
    }
    return result('supported', null);
  });
}
