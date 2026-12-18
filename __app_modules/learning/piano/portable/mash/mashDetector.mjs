/**
 * mashDetector — notices a fist, a forearm or a flurry on the keys. Pure,
 * causal (decides each note as it arrives), no React, injected times.
 *
 * Feed it HUMAN note-ons only (humanNoteClassifier already dropped the piano's
 * own rhythm, accompaniment and clockwork notes). Two rules, either trips a
 * burst:
 *   - cluster: >= cluster.keys DISTINCT keys go down within cluster.withinMs.
 *   - rate:    >= notesPerSecond * windowMs/1000 note-ons inside windowMs.
 * After a burst the detector stays quiet for rearmMs, so one episode is one
 * burst, not one per press. Bursts are also counted in a rolling
 * escalation.windowMinutes so a caller can escalate (`burst` = Nth in window).
 */
// Defaults calibrated on 2026-12-18 history takes (see the commit message):
// normal play peaks at 7 distinct keys / 150 ms and ~16 note-ons/s over 3 s;
// the mash takes reach 10-29 keys and 34-68 note-ons/s.
export const MASH_DEFAULTS = Object.freeze({
  cluster: Object.freeze({ keys: 8, withinMs: 150 }),
  rate: Object.freeze({ notesPerSecond: 20, windowMs: 3000 }),
  rearmMs: 20000,
  escalation: Object.freeze({ windowMinutes: 10 }),
});

export function createMashDetector(options = {}) {
  const cluster = { ...MASH_DEFAULTS.cluster, ...(options.cluster || {}) };
  const rate = { ...MASH_DEFAULTS.rate, ...(options.rate || {}) };
  const rearmMs = options.rearmMs ?? MASH_DEFAULTS.rearmMs;
  const escalationMs = (options.escalation?.windowMinutes ?? MASH_DEFAULTS.escalation.windowMinutes) * 60000;
  const rateNeeded = Math.ceil(rate.notesPerSecond * rate.windowMs / 1000);
  const keep = Math.max(cluster.withinMs, rate.windowMs);

  /** note-ons still inside the longest window: { midi, at } */
  let recent = [];
  const held = new Set();
  let quietUntil = -Infinity;
  let bursts = [];

  /** @returns a burst object when this note trips a rule, else null */
  function noteOn({ midi, velocity = 64, at }) {
    if (velocity === 0) { held.delete(midi); return null; }
    held.add(midi);
    recent.push({ midi, at });
    const from = at - keep;
    let i = 0;
    while (i < recent.length && recent[i].at < from) i++;
    if (i) recent = recent.slice(i);
    if (at < quietUntil) return null;

    let kind = null;
    let keys = 0;
    let span = 0;
    const clusterFrom = at - cluster.withinMs;
    const inCluster = recent.filter((n) => n.at >= clusterFrom);
    const distinct = new Set(inCluster.map((n) => n.midi));
    if (distinct.size >= cluster.keys) {
      kind = 'cluster';
      keys = distinct.size;
      span = at - inCluster[0].at;
    } else {
      const rateFrom = at - rate.windowMs;
      const inWindow = recent.filter((n) => n.at >= rateFrom);
      if (inWindow.length >= rateNeeded) {
        kind = 'rate';
        keys = new Set(inWindow.map((n) => n.midi)).size;
        span = at - inWindow[0].at;
      }
    }
    if (!kind) return null;

    const windowed = recent.filter((n) => n.at >= at - rate.windowMs);
    const perSecond = Math.round((windowed.length / (rate.windowMs / 1000)) * 10) / 10;
    quietUntil = at + rearmMs;
    bursts = bursts.filter((t) => t > at - escalationMs);
    bursts.push(at);
    recent = [];
    return { kind, keys, span, rate: perSecond, held: held.size, at, burst: bursts.length };
  }

  function noteOff({ midi }) { held.delete(midi); }
  function reset() { recent = []; held.clear(); quietUntil = -Infinity; bursts = []; }

  return { noteOn, noteOff, reset };
}

export default createMashDetector;
