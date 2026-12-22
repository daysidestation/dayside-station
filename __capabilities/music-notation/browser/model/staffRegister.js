import { STAFF_GEOMETRY, staffYForPosition } from './staffGeometry.js';
import { getStaffPositionOnClef } from './pitch.js';
import { HAND_PIVOT } from './handSplit.js';
export const STAFF_REGISTER_COSTS = Object.freeze({
  center: 0.08,
  ledger: 0.8,
  reach: 0.1,
  closeSplit: 1.5,
  continuity: 0.05,
  changedPart: 6,
  missingPart: 12,
  registerChange: 0.8,
  residual: 8,
  collision: 0.3,
  wrongSide: 500,
  unearnedShift: 100,
  outsideFrame: 1000
});
// An octave clef (or local ottava) only relieves ledger lines on a staff's OUTER
// side: high notes on treble (8 above), low notes on bass (8 below). Bass never
// moves up and treble never moves down; the other staff is right there.
const OCTAVES = Object.freeze({ treble: [0, 1, 2], bass: [-2, -1, 0] });
// Two ledger lines beyond the plain staff: the least that justifies a shift.
const LEDGER_REACH = 4;
const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
const position = (m, staff) => getStaffPositionOnClef(m, staff).position;
export const displayStaffMidi = (midi, part) => midi - 12 * (part.octave + part.residualOctave);
const earnsShift = (midis, staff) => midis.some(m => {
  const p = position(m, staff);
  return staff === 'treble' ? p >= 8 + LEDGER_REACH : p <= -LEDGER_REACH;
});
function rawPartCost(midis, staff, octave, previous, cache) {
  if (!midis.length) return 0;
  const continuity = previous?.length ? STAFF_REGISTER_COSTS.continuity * (mean(midis) - mean(previous)) ** 2 : 0;
  const cacheKey = `${staff}/${octave}/${midis.join('.')}`;
  if (cache?.has(cacheKey)) return cache.get(cacheKey) + continuity;
  const w = STAFF_REGISTER_COSTS;
  const positions = midis.map(m => position(m - 12 * octave, staff));
  let cost = mean(positions.map(p => w.center * (p - 4) ** 2 + w.ledger * Math.max(0, -p, p - 8) ** 2));
  cost += w.reach * Math.max(0, midis.at(-1) - midis[0] - 14) ** 2;
  // Actual outer frame, independent of the conventional five staff lines.
  const ys = positions.map(p => staffYForPosition(p, staff));
  if (ys.some(y => y < STAFF_GEOMETRY.top + 15 || y > STAFF_GEOMETRY.bottom - 23)) cost += w.outsideFrame;
  cache?.set(cacheKey, cost);
  return cost + continuity;
}
function partChoice(midis, staff, octave, previous, cache) {
  if (!midis.length) return {
    cost: 0,
    residualOctave: 0
  };
  let best = null;
  for (const totalOctave of OCTAVES[staff]) {
    const residualOctave = totalOctave-octave;
    const cost = rawPartCost(midis, staff, totalOctave, previous, cache) + STAFF_REGISTER_COSTS.residual * Math.abs(residualOctave);
    if (!best || cost < best.cost || cost === best.cost && Math.abs(residualOctave) < Math.abs(best.residualOctave)) best = {
      cost,
      residualOctave
    };
  }
  return best;
}
function assign(midis, octaves, previous = {}, cache) {
  const notes = [...new Set(midis)].sort((a, b) => a - b);
  let best = null;
  for (let k = 0; k <= notes.length; k++) {
    const bass = notes.slice(0, k),
      treble = notes.slice(k);
    const bp = partChoice(bass, 'bass', octaves.bass, previous.bass, cache),
      tp = partChoice(treble, 'treble', octaves.treble, previous.treble, cache);
    let cost = bp.cost + tp.cost;
    // Middle C and up, with nothing below it, is treble even when the last bass
    // note was nearer. The bass staff is for a column that reaches below middle C.
    if (!treble.length && bass[0] >= HAND_PIVOT) cost += STAFF_REGISTER_COSTS.wrongSide;
    // Silence alone is not evidence of a lost part. When notes still straddle
    // the established ranges, collapsing both parts must pay continuity too.
    if (previous.bass?.length && previous.treble?.length && (!bass.length || !treble.length)) {
      const boundary = (mean(previous.bass) + mean(previous.treble)) / 2;
      if (notes[0] < boundary && notes.at(-1) > boundary) cost += STAFF_REGISTER_COSTS.missingPart;
    }
    if (bass.length && treble.length) {
      cost += STAFF_REGISTER_COSTS.closeSplit * Math.max(0, 7 - treble[0] + bass.at(-1));
      for (const b of bass) for (const t of treble) {
        const by = staffYForPosition(position(b - 12 * (octaves.bass + bp.residualOctave), 'bass'), 'bass');
        const ty = staffYForPosition(position(t - 12 * (octaves.treble + tp.residualOctave), 'treble'), 'treble');
        cost += STAFF_REGISTER_COSTS.collision * Math.max(0, 12 - Math.abs(by - ty)) ** 2;
      }
    }
    for (const m of bass) if (previous.treble?.includes(m)) cost += STAFF_REGISTER_COSTS.changedPart;
    for (const m of treble) if (previous.bass?.includes(m)) cost += STAFF_REGISTER_COSTS.changedPart;
    if (!best || cost < best.cost) best = {
      bass,
      treble,
      cost
    };
  }
  return best ?? {
    bass: [],
    treble: [],
    cost: 0
  };
}
export function rankStaffCandidates({
  columns,
  previousParts = {},
  octaves = {
    treble: 0,
    bass: 0
  }
}) {
  const ranked = [];
  const geometryCache = new Map();
  for (const treble of OCTAVES.treble) for (const bass of OCTAVES.bass) {
    const pair = {
      treble,
      bass
    };
    let prior = previousParts;
    let cost = 0;
    let last = {
      bass: [],
      treble: []
    };
    let sawBass = false,
      sawTreble = false;
    const earned = { treble: 0, bass: 0 }, played = { treble: 0, bass: 0 };
    for (const column of columns) {
      last = assign(column.midis, pair, prior, geometryCache);
      cost += last.cost;
      for (const staff of ['treble', 'bass']) if (last[staff].length) {
        played[staff]++;
        if (earnsShift(last[staff], staff)) earned[staff]++;
      }
      if (last.bass.length) {
        sawBass = true;
        prior = {
          ...prior,
          bass: last.bass
        };
      }
      if (last.treble.length) {
        sawTreble = true;
        prior = {
          ...prior,
          treble: last.treble
        };
      }
    }
    cost /= Math.max(1, columns.length);
    // Entering a shift takes a part that mostly sits off the plain staff; keeping
    // one takes at least one such column still in evidence.
    for (const staff of ['treble', 'bass']) if (pair[staff] && played[staff]) {
      const holds = pair[staff] === octaves[staff] ? earned[staff] > 0 : earned[staff] * 2 >= played[staff];
      if (!holds) cost += STAFF_REGISTER_COSTS.unearnedShift;
    }
    const dt = treble - octaves.treble,
      db = bass - octaves.bass;
    cost += STAFF_REGISTER_COSTS.registerChange * (Math.abs(dt) + Math.abs(db));
    if (!sawBass && db || !sawTreble && dt) cost += STAFF_REGISTER_COSTS.outsideFrame;
    ranked.push({
      octaves: pair,
      cost,
      feasible: cost < STAFF_REGISTER_COSTS.outsideFrame,
      confidence: 0,
      parts: {
        treble: {
          midis: last.treble,
          octave: treble,
          residualOctave: 0
        },
        bass: {
          midis: last.bass,
          octave: bass,
          residualOctave: 0
        }
      }
    });
  }
  ranked.sort((a, b) => a.cost - b.cost || Math.abs(a.octaves.treble - octaves.treble) + Math.abs(a.octaves.bass - octaves.bass) - (Math.abs(b.octaves.treble - octaves.treble) + Math.abs(b.octaves.bass - octaves.bass)) || a.octaves.treble - b.octaves.treble || a.octaves.bass - b.octaves.bass);
  for (const candidate of ranked) candidate.confidence = Math.max(0, (ranked[1]?.cost ?? candidate.cost) - candidate.cost);
  return ranked;
}

// Rare initial/outlier columns may need a local mark before sufficient register
// evidence exists. Evaluate the whole assigned range, never its lowest key alone.
export function fitStaffPart(part, staff) {
  const chosen = partChoice(part.midis, staff, part.octave);
  return chosen.residualOctave === part.residualOctave ? part : {
    ...part,
    residualOctave: chosen.residualOctave
  };
}
