import moment from 'moment-timezone';
import { MIN_HR_READINGS } from '../../../shared/junkSession.mjs';

const MIN_DURATION_MS = 60_000;
const ZONE_CODES = { rest: 'r', cool: 'c', active: 'a', warm: 'w', hot: 'h', fire: 'f' };

/** Run-length text, as the browser stores a series. */
function encode(values) {
  const runs = [];
  for (const value of values) {
    const last = runs.at(-1);
    if (last && last[0] === value) last[1] += 1;
    else runs.push([value, 1]);
  }
  return JSON.stringify(runs.map(([value, count]) => (count === 1 ? value : [value, count])));
}

/** The last reading in each interval, or null when there was none. */
function resample(readings, ticks, intervalMs) {
  return Array.from({ length: ticks }, (_, tick) => {
    const from = Math.round(tick * intervalMs / 1000);
    const to = Math.round((tick + 1) * intervalMs / 1000);
    const latest = readings.slice(from, to).findLast(value => value > 0 || value === 0);
    return latest === undefined ? null : Math.round(latest);
  });
}

function runningTotal(values) {
  let total = 0;
  return values.map(value => { total += value; return total; });
}

/**
 * A finished ride, given as one reading per second, in the form the browser
 * saves its own sessions (`PersistenceManager.persistSession`). Answers
 * `{ session }`, or `{ reason }` when Fitness would not keep a ride this short.
 *
 * @param {Object} input
 * @param {{participantId: string, title: string, startedAt: number, endedAt: number, heartRate: Array, cadence: Array}} input.workout
 * @param {Array<{id: string, min: number, color: string, rings: number}>} input.zones
 * @param {Object<string, number>} input.zoneOverrides - this person's own zone starts
 */
export function buildRecordedSession({ workout, displayName, zones, zoneOverrides, intervalMs, timezone }) {
  const { participantId, title, startedAt, endedAt } = workout;
  const durationMs = endedAt - startedAt;
  if (durationMs < MIN_DURATION_MS) return { reason: 'too-short' };

  const ticks = Math.floor(durationMs / intervalMs);
  const heartRate = resample(workout.heartRate, ticks, intervalMs);
  const measured = heartRate.filter(bpm => bpm > 0);
  if (measured.length < MIN_HR_READINGS) return { reason: 'too-little-heart-rate' };
  const cadence = resample(workout.cadence, ticks, intervalMs);

  const ladder = zones.map(zone => ({ ...zone, min: zoneOverrides[zone.id] ?? zone.min, rings: zone.rings || 0 }))
    .sort((a, b) => b.min - a.min);
  const zoneAt = heartRate.map(bpm => (bpm > 0 ? ladder.find(zone => bpm >= zone.min) ?? null : null));

  const buckets = Object.fromEntries(zones.map(zone => [zone.color, 0]));
  const zoneTicks = {};
  for (const zone of zoneAt) {
    if (!zone) continue;
    buckets[zone.color] += zone.rings;
    zoneTicks[zone.id] = (zoneTicks[zone.id] ?? 0) + 1;
  }
  const rings = runningTotal(zoneAt.map(zone => zone?.rings ?? 0));
  const totalRings = rings.at(-1);
  const beats = runningTotal(heartRate.map(bpm => (bpm ?? 0) / 60_000 * intervalMs)).map(total => Math.round(total * 10) / 10);

  const local = time => moment.tz(time, timezone);
  const start = local(startedAt).format('YYYY-MM-DD HH:mm:ss.SSS');
  const end = local(endedAt).format('YYYY-MM-DD HH:mm:ss.SSS');
  const id = local(startedAt).format('YYYYMMDDHHmmss');

  return { session: {
    sessionId: id, version: 3, timezone, startTime: start, endTime: end,
    session: { id, date: start.slice(0, 10), start, end, duration_seconds: Math.round(durationMs / 1000) },
    finalized: true, provisional: false,
    participants: { [participantId]: { display_name: displayName, is_primary: true } },
    timeline: {
      interval_seconds: Math.round(intervalMs / 1000), tick_count: ticks, pruned_ticks: 0, encoding: 'rle', events: [],
      series: {
        [`${participantId}:hr`]: encode(heartRate),
        [`${participantId}:zone`]: encode(zoneAt.map(zone => (zone ? ZONE_CODES[zone.id] ?? zone.id : null))),
        [`${participantId}:beats`]: encode(beats),
        [`${participantId}:rings`]: encode(rings),
        ...(cadence.some(rpm => rpm > 0) && { [`${participantId}:rpm`]: encode(cadence) }),
        'global:rings': encode(rings),
      },
    },
    treasureBox: { ringTimeUnitMs: intervalMs, totalRings, buckets },
    summary: {
      participants: { [participantId]: {
        rings: totalRings,
        hr_avg: Math.round(measured.reduce((sum, bpm) => sum + bpm, 0) / measured.length),
        hr_max: Math.max(...measured), hr_min: Math.min(...measured),
        zone_minutes: Object.fromEntries(Object.entries(zoneTicks)
          .map(([zone, count]) => [zone, Math.round(count * intervalMs / 600) / 100])),
      } },
      // The program the rider followed. It is not in the library, so it has no content id.
      media: [{ title, mediaType: 'video', durationMs, primary: true }],
      rings: { total: totalRings, buckets },
      challenges: { total: 0, succeeded: 0, failed: 0 },
      voiceMemos: [],
    },
  } };
}
