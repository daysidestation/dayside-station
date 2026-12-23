const aliasPattern = /^sensor-[a-z0-9][a-z0-9-]{0,63}$/;

export function isRecordingSensorKind(kind) {
  return kind === 'heart-rate' || kind === 'cadence';
}

export function validTakeSensorAliases({ sourceIds, sources }) {
  return Array.isArray(sourceIds) && Array.isArray(sources) && sources.length === sourceIds.length
    && [...sources].every(source => sourceIds.includes(source?.sourceId)
      && typeof source.alias === 'string' && aliasPattern.test(source.alias) && isRecordingSensorKind(source.kind))
    && new Set(sources.map(({ sourceId }) => sourceId)).size === sources.length
    && new Set(sources.map(({ alias }) => alias)).size === sources.length;
}

export function sanitizeSensorEvent(grant, event) {
  if (!event || typeof grant?.takeId !== 'string' || !grant.takeId
    || typeof grant.generation !== 'string' || !grant.generation
    || !validTakeSensorAliases(grant)
    || !Number.isSafeInteger(event.measuredAt) || event.measuredAt < 0) return null;
  const source = grant.sources.find(({ sourceId }) => sourceId === event.sourceId);
  if (!source || source.kind !== event.kind) return null;

  const { takeId, generation } = grant;
  const { kind, measuredAt } = event;
  const { alias } = source;
  if (kind === 'heart-rate') {
    const bpm = event.values?.bpm;
    if (!Number.isInteger(bpm) || bpm < 50 || bpm > 230) return null;
    return { takeId, generation, alias, kind, measuredAt, values: { bpm } };
  }
  const rpm = event.values?.rpm;
  if (!Number.isFinite(rpm) || rpm < 0) return null;
  return { takeId, generation, alias, kind, measuredAt, values: { rpm } };
}

export function normalizeRecordingAntCounter(kind, counter) {
  if (!isRecordingSensorKind(kind) || !Number.isSafeInteger(counter) || counter < 0) return null;
  return counter % (kind === 'heart-rate' ? 256 : 65_536);
}

export function recordingAntCounterAdvances(kind, previous, current) {
  const modulo = kind === 'heart-rate' ? 256 : 65_536;
  const advance = (current - previous + modulo) % modulo;
  return advance > 0 && advance < modulo / 2;
}
