// Whole-session heart-rate sparkline for tall rider cards: pure helpers.
// The series is the 5s timeline (one slot per tick, null while the strap is
// silent); hrTrendScale.js samples it onto the log time axis. Paths are drawn
// in (x 0..100, bpm) user space and trendTransform maps bpm onto the viewBox.
import { ZONE_COLORS } from '../../shared/constants/fitness.js';

// A card shows its trend at >= ON px and hides it below OFF px, so a
// ResizeObserver wobble or a zone header appearing can't flicker it.
export const TREND_ON_PX = 116;
export const TREND_OFF_PX = 108;
// Single rider with a trend: the card grows into the roster's room so the
// chart fills it rather than leaving an empty band below a short card (owner
// decision 2026-10-23: taller is fine when the space is used well). The cap
// only stops absurd heights on very tall screens. Without a trend: 132.
export const TREND_SINGLE_CAP_PX = 560;
// Below this many real readings the card shows the collecting state instead
// of a line too sparse to read. Readings, not ticks: a dropout doesn't count.
export const TREND_MIN_READINGS = 5;
// Zone bands are open-ended in practice: the outer bands reach these bounds.
const BAND_FLOOR = 0;
const BAND_CEILING = 400;
const NEUTRAL = 'rgba(255,255,255,0.6)';

export function trendVisible(wasVisible, cardHeight) {
  if (!Number.isFinite(cardHeight)) return false;
  return wasVisible ? cardHeight >= TREND_OFF_PX : cardHeight >= TREND_ON_PX;
}

// The session always carries a fallback timebase (no tickCount); only a real
// timeline has one. Without it there is no series to draw, so no trend box —
// otherwise a strap flapping before any session would hold a tall card and a
// spinner that never resolves.
export function trendsAvailable(getSeries, timebase) {
  return typeof getSeries === 'function' && Number.isFinite(timebase?.tickCount);
}

export function trendReady(prefix) {
  return Boolean(prefix) && prefix.count[prefix.length] >= TREND_MIN_READINGS;
}

// Stable per-rider y-range: the rider's own zone thresholds bound it, and it
// widens only when the data leaves them, so the line doesn't jump each tick.
export function hrTrendRange(buckets, thresholds = []) {
  const values = buckets.map((b) => b.hr).filter(Number.isFinite);
  const marks = thresholds.filter((t) => Number.isFinite(t) && t > 0);
  if (!values.length && !marks.length) return null;
  const lowMark = marks.length ? Math.min(...marks) - 10 : Infinity;
  const highMark = marks.length ? Math.max(...marks) + 10 : -Infinity;
  let lo = Math.min(lowMark, ...values);
  let hi = Math.max(highMark, ...values);
  if (!marks.length) { lo -= 5; hi += 5; }
  if (hi - lo < 20) { const mid = (hi + lo) / 2; lo = mid - 10; hi = mid + 10; }
  return [lo, hi];
}

const r2 = (v) => Math.round(v * 100) / 100;

// Monotone cubic (Fritsch–Carlson) through each run of non-null points, so the
// line is smooth but never overshoots a reading. A null starts a new subpath
// (trendPaths bridges the short ones); a lone point is a dot under the round cap.
export function monotonePath(points) {
  return splitRuns(points).map(runPath).join(' ');
}

function splitRuns(points) {
  const runs = [];
  let run = [];
  for (const p of points || []) {
    if (Number.isFinite(p?.hr)) run.push(p);
    else if (run.length) { runs.push(run); run = []; }
  }
  if (run.length) runs.push(run);
  return runs;
}

// A dropout no longer than this is bridged: 24 ticks = 2 minutes. Past it the
// rider was away from the strap, and a line across would invent a workout.
export const TREND_BRIDGE_MAX_TICKS = 24;

// The measured line and its bridges, as two paths. `d` is monotonePath. `bridge`
// joins the reading before a short dropout straight to the reading after it;
// it is drawn fainter and dashed, so it reads as "not measured". A dropout
// that has not ended yet has no far side and stays open. Points need the
// lo/hi ticks sampleTrend gives them; without those nothing is bridged.
export function trendPaths(points, maxBridgeTicks = TREND_BRIDGE_MAX_TICKS) {
  const runs = splitRuns(points);
  const bridges = [];
  for (let i = 1; i < runs.length; i++) {
    const a = runs[i - 1][runs[i - 1].length - 1];
    const b = runs[i][0];
    const missing = b.lo - a.hi - 1;
    if (!(missing >= 0 && missing <= maxBridgeTicks)) continue;
    bridges.push(`M${r2(a.x)},${r2(a.hr)} L${r2(b.x)},${r2(b.hr)}`);
  }
  return { d: runs.map(runPath).join(' '), bridge: bridges.join(' ') };
}

function runPath(run) {
  const n = run.length;
  const head = `M${r2(run[0].x)},${r2(run[0].hr)}`;
  if (n === 1) return `${head} h0.01`;
  if (n === 2) return `${head} L${r2(run[1].x)},${r2(run[1].hr)}`;
  const dx = [];
  const m = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = run[i + 1].x - run[i].x;
    m[i] = dx[i] > 0 ? (run[i + 1].hr - run[i].hr) / dx[i] : 0;
  }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) { t[i] = 0; continue; }
    const w1 = 2 * dx[i] + dx[i - 1];
    const w2 = dx[i] + 2 * dx[i - 1];
    t[i] = (w1 + w2) / (w1 / m[i - 1] + w2 / m[i]);
  }
  t[n - 1] = m[n - 2];
  let d = head;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    const a = run[i];
    const b = run[i + 1];
    d += ` C${r2(a.x + h)},${r2(a.hr + t[i] * h)} ${r2(b.x - h)},${r2(b.hr - t[i + 1] * h)} ${r2(b.x)},${r2(b.hr)}`;
  }
  return d;
}

// The rider's zone ladder, from the first source that actually has one. The
// ZoneProfileStore profile is the source that carries it in production; vitals
// and zone-progress entries usually don't (an empty array is truthy, so a plain
// `a || b` would stop at it and colour the whole line neutral).
export function pickZoneSequence(...candidates) {
  for (const candidate of candidates) {
    if (Array.isArray(candidate) && candidate.some((z) => Number.isFinite(z?.threshold))) return candidate;
  }
  return [];
}

// One band per zone, threshold to next threshold in bpm. The line is clipped
// to each band and stroked in its colour, so the colour changes exactly where
// the line crosses a threshold, mid-segment included.
export function zoneBands(zoneSequence) {
  const zones = (Array.isArray(zoneSequence) ? zoneSequence : [])
    .filter((z) => Number.isFinite(z?.threshold))
    .slice()
    .sort((a, b) => a.threshold - b.threshold);
  if (!zones.length) return [{ key: '0-none', id: 'none', color: NEUTRAL, lo: BAND_FLOOR, hi: BAND_CEILING }];
  return zones.map((z, i) => ({
    key: `${i}-${String(z.id).replace(/[^a-zA-Z0-9_-]/g, '')}`,
    id: String(z.id),
    color: ZONE_COLORS[String(z.id).toLowerCase()] || z.color || NEUTRAL,
    lo: i === 0 ? BAND_FLOOR : z.threshold,
    hi: i === zones.length - 1 ? BAND_CEILING : zones[i + 1].threshold,
  }));
}

// Maps bpm user space onto viewBox y: hi → 0, lo → 100. x passes through.
export function trendTransform([lo, hi]) {
  const a = -100 / (hi - lo);
  const b = (100 * hi) / (hi - lo);
  return `matrix(1 0 0 ${+a.toFixed(4)} 0 ${+b.toFixed(4)})`;
}

// Fire has no next zone, so the progress bar would be an empty track. When the
// card shows Fire (its display record, lib/displayZone.js) it renders full and
// pulses instead.
export function zoneBarState({ zoneId, showBar, progress }) {
  if (zoneId === 'fire') return { show: true, max: true, percent: 100 };
  if (!showBar && progress == null) return { show: false, max: false, percent: 0 };
  const p = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  return { show: true, max: false, percent: Math.round(p * 100) };
}
