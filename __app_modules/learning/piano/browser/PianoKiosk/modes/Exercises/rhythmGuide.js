import { buildTempoMap, msAtQuarter } from '../../../../../../../__capabilities/music-notation/browser/scoreTimeline.js';

/** Onsets are distinct tap times relative to the click grid. Index -1 is the lead-in. */
export function rhythmGuideAt(nowMs, onsetsMs, beatMs) {
  let index = -1;
  while (onsetsMs[index + 1] <= nowMs) index++;
  const next = onsetsMs[index + 1];
  const fraction = index >= 0 && next != null ? (nowMs - onsetsMs[index]) / (next - onsetsMs[index]) : 0;
  const anticipation = next == null ? 0 : Math.max(0, 1 - (next - nowMs) / beatMs);
  const beats = nowMs / beatMs;
  const pulse = Math.max(0, 1 - (beats - Math.floor(beats)) * 4);
  return { index, fraction, anticipation, pulse };
}

/** Read either transport in score time. Keep fractional count-ins on the metronome grid.
 * Express time at the opening tempo so one beat stays one beat through tempo changes. */
export function rhythmClock(expectation, countIn, demoPosition, getSnapshot) {
  const map = buildTempoMap(expectation.tempoMap);
  const quarterMs = 60000 / map[0].bpm;
  const segments = map.map(({ onsetQuarter, bpm }) => ({
    at: msAtQuarter(map, onsetQuarter), start: onsetQuarter * quarterMs, rate: bpm / map[0].bpm,
  })).reverse();
  const first = expectation.events[0].onsetQuarter;
  const taps = expectation.events.filter(event => event.notes.length);
  const origin = countIn.entry === 'unaligned' ? 0 : first;
  const shift = countIn.leadInMs - origin * quarterMs;
  const onsets = taps.map(event => event.onsetQuarter * quarterMs + shift);
  const firstMs = msAtQuarter(map, first);
  function read(now = Date.now()) {
    let position;
    if (demoPosition) {
      position = demoPosition() + firstMs;
    } else {
      const take = getSnapshot();
      const time = take.paused ? take.pausedAt : Math.max(now, take.resumingUntil ?? 0);
      position = time - take.startedAt - take.leadInMs + msAtQuarter(map, take.originQuarter ?? 0);
    }
    const segment = segments.find(item => item.at <= position) ?? segments.at(-1);
    return rhythmGuideAt(segment.start + (position - segment.at) * segment.rate + shift, onsets, countIn.periodMs);
  }
  return { taps, read };
}
