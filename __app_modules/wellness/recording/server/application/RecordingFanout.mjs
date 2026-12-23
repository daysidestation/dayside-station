import { recordingAntCounterAdvances } from '../../../fitness/server/domain-recording-sample.mjs';
import { isRecordingId } from './RecordingGrantStore.mjs';
import { sanitizeSensorEvent } from './TakeSensorAliases.mjs';

const takeFields = ['instanceId', 'generation', 'takeId', 'participantId'];
const eventFields = ['generation', 'takeId', 'alias', 'kind', 'measuredAt', 'values'];
const sampleLifetimeMs = 4_000;
const duplicateWindowMs = 50;

const fieldsAreExact = (value, fields) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
const matchesTake = (first, second) => first && second && takeFields.every(field => first[field] === second[field]);
const isCurrentSample = (timestamp, now) => timestamp <= now && timestamp > now - sampleLifetimeMs;
const receipt = delivered => ({ delivered, discarded: 1 - delivered, homeDelivered: 0 });

export async function fanoutRecordingEvent(event, grant, bus, ant) {
  const now = bus.now();
  if (grant?.state !== 'recording' || !isRecordingId(grant.participantId) || !grant.instanceId
    || grant.acquisition?.status !== 'acquired' || !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= now
    || !fieldsAreExact(event, eventFields) || event.generation !== grant.generation || event.takeId !== grant.takeId
    || !isCurrentSample(event.measuredAt, now)) return receipt(0);

  const source = grant.sources?.find(({ alias }) => alias === event.alias);
  const sanitized = source && sanitizeSensorEvent(grant, { ...event, sourceId: source.sourceId });
  if (!sanitized || !fieldsAreExact(event.values, Object.keys(sanitized.values))) return receipt(0);

  const identity = Object.fromEntries(takeFields.map(field => [field, grant[field]]));
  return receipt(bus.publishToTake(identity, sanitized, ant) === true ? 1 : 0);
}

export function createRecordingFanout({ isDisplayAttached, now = Date.now, scheduleSampleExpiry }) {
  let current;

  function clear() {
    for (const sample of current?.samples.values() ?? []) sample.cancelExpiry();
    current = undefined;
  }

  const bus = {
    now,
    publishToTake(identity, { alias, kind, measuredAt, values }, ant) {
      if (!isDisplayAttached(identity)) {
        if (matchesTake(current?.identity, identity)) clear();
        return false;
      }
      if (!matchesTake(current?.identity, identity)) {
        clear();
        current = { identity, samples: new Map(), antCounters: new Map() };
      }

      if (ant) {
        const source = `${alias}:${ant.binding}`;
        const last = current.antCounters.get(source);
        if (last !== undefined && !recordingAntCounterAdvances(kind, last, ant.counter)) return false;
        current.antCounters.set(source, ant.counter);
      }
      const field = Object.keys(values)[0];
      const value = values[field];
      const previous = current.samples.get(alias);
      if (previous) {
        const age = measuredAt - previous.measuredAt;
        if (age < 0 || !ant && (age === 0 || value === previous.value && age < duplicateWindowMs)) return false;
      }
      previous?.cancelExpiry();
      const { samples } = current;
      const cancelExpiry = scheduleSampleExpiry(() => samples.delete(alias), measuredAt + sampleLifetimeMs - now());
      samples.set(alias, { field, measuredAt, value, cancelExpiry });
      return true;
    },
  };

  return Object.freeze({
    accept: (event, grant, ant) => fanoutRecordingEvent(event, grant, bus, ant),
    clear,
    readRecordingMetrics(identity) {
      if (!matchesTake(current?.identity, identity)) return {};
      if (!isDisplayAttached(identity)) {
        clear();
        return {};
      }
      const time = now();
      const latest = {};
      for (const [alias, sample] of current.samples) {
        if (!isCurrentSample(sample.measuredAt, time)) {
          sample.cancelExpiry();
          current.samples.delete(alias);
        }
        else if (!latest[sample.field] || latest[sample.field].measuredAt < sample.measuredAt) latest[sample.field] = sample;
      }
      return Object.fromEntries(Object.entries(latest).map(([field, sample]) => [field, sample.value]));
    },
  });
}
