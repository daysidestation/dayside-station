// Reflex Ball: the streak engine and the anti-cheat math. Pure: no clock, no
// I/O. The browser runs the engine on live punches; the server recomputes the
// verdict from a saved run's punches with its own config, so a run's status
// never rests on what the browser claimed.
//
// A run starts on the first punch (a valid frame at or above the force floor)
// and goes on while each punch lands within the streak window of the previous
// one. The ball's counter tells us about frames the radio lost: a skip of up to
// `max_missed_frames` counts those punches when the elapsed time fits within
// window x (skipped + 1). The ball drops its link every few seconds even
// mid-combo, so a drop decides nothing: the next frame's counter and timing
// do, and the screen's clock waits up to `resume_wait_ms` for it. A larger
// skip or a ball restart (counter reset) ends the run as `interrupted`, never
// as a fumble against the player. A pause past the window is a `fumble`; the
// shell ending it is `stopped`.

export const END_REASONS = Object.freeze(['fumble', 'stopped', 'interrupted']);
export const ANTI_CHEAT_MODES = Object.freeze(['record-only', 'mark']);

export const REFLEX_BALL_DEFAULTS = Object.freeze({
  /** Equipment id of the ball; null = the first `punching_ball` equipment. */
  equipment_id: null,
  /** Real play (2026-12-18): an adult's steady combo ran 270-2117 ms between punches. */
  streak_window_ms: 2000,
  /** Raw force units: about the lightest real punch measured. */
  force_floor: 280,
  /** Lost frames a single gap may carry (up to 4 seen around one link drop). */
  max_missed_frames: 5,
  /** How long the screen waits after the last punch for the ball to come back
   *  (silence before a drop ~2 s, a reconnect 1-2 s) before calling the run over. */
  resume_wait_ms: 6000,
  /** Relay jitter allowed before the screen's clock ends a run. */
  tick_grace_ms: 250,
  /** How long the run-over summary stays before Ready. */
  summary_ms: 6000,
  /** Today's top runs shown beside the count. */
  board_size: 5,
  anti_cheat: Object.freeze({
    mode: 'record-only',
    min_streak: 15,
    /** Interval coefficient of variation below this = too regular (pendulum). */
    interval_cv_min: 0.1,
    /** Force spread around its own geometric trend (log residual, about a CV), below this = too smooth. */
    force_residual_cv_min: 0.05,
    /** HR must rise at least this much across the run... */
    hr_rise_min_bpm: 5,
    /** ...when the run lasts at least this long (HR lags effort). */
    hr_min_run_s: 20,
    /** Flagged signals needed before a run is suspect (never one alone by default). */
    signals_required: 2,
  }),
});

const positive = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 && value !== '' && value !== null && typeof value !== 'boolean' ? Number(value) : fallback);
const nonNegative = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) >= 0 && value !== '' && value !== null && typeof value !== 'boolean' ? Number(value) : fallback);

/** The household's `reflex_ball` block over the defaults; bad values fall back. */
export function resolveReflexBallConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const d = REFLEX_BALL_DEFAULTS;
  const ac = src.anti_cheat && typeof src.anti_cheat === 'object' ? src.anti_cheat : {};
  return {
    equipment_id: typeof src.equipment_id === 'string' && src.equipment_id ? src.equipment_id : null,
    streak_window_ms: positive(src.streak_window_ms, d.streak_window_ms),
    force_floor: nonNegative(src.force_floor, d.force_floor),
    max_missed_frames: Number.isInteger(src.max_missed_frames) && src.max_missed_frames >= 0 ? src.max_missed_frames : d.max_missed_frames,
    tick_grace_ms: nonNegative(src.tick_grace_ms, d.tick_grace_ms),
    resume_wait_ms: nonNegative(src.resume_wait_ms, d.resume_wait_ms),
    summary_ms: positive(src.summary_ms, d.summary_ms),
    board_size: Number.isInteger(src.board_size) && src.board_size > 0 ? src.board_size : d.board_size,
    anti_cheat: {
      mode: ANTI_CHEAT_MODES.includes(ac.mode) ? ac.mode : d.anti_cheat.mode,
      min_streak: Number.isInteger(ac.min_streak) && ac.min_streak >= 3 ? ac.min_streak : d.anti_cheat.min_streak,
      interval_cv_min: nonNegative(ac.interval_cv_min, d.anti_cheat.interval_cv_min),
      force_residual_cv_min: nonNegative(ac.force_residual_cv_min, d.anti_cheat.force_residual_cv_min),
      hr_rise_min_bpm: nonNegative(ac.hr_rise_min_bpm, d.anti_cheat.hr_rise_min_bpm),
      hr_min_run_s: nonNegative(ac.hr_min_run_s, d.anti_cheat.hr_min_run_s),
      signals_required: Number.isInteger(ac.signals_required) && ac.signals_required >= 1 ? ac.signals_required : d.anti_cheat.signals_required,
    },
  };
}

// ── The engine ──────────────────────────────────────────────────────────────

/** No run in hand. */
export function idleState() { return { run: null }; }

/**
 * A `ble_punching_ball` payload as an engine punch, or null when it is not a
 * countable frame (duplicate, rejected, bad checksum, link event).
 * `localAt` is when this screen received it (its own clock, for the timeout).
 */
export function punchFromPayload(payload, localAt) {
  const data = payload?.data;
  if (data?.event !== 'punch') return null;
  const p = data.punch || {};
  if (p.checksumOk === false || !Number.isFinite(p.force)) return null;
  const at = Date.parse(p.receivedAt);
  return {
    at: Number.isFinite(at) ? at : localAt,
    mono: Number.isFinite(p.receivedAtMono) ? p.receivedAtMono : null,
    localAt,
    force: p.force,
    counter: Number.isFinite(p.hitCounter) ? p.hitCounter : null,
    unseen: Number.isFinite(p.unseen) ? p.unseen : 0,
    counterReset: p.counterReset === true,
    afterReconnect: p.afterReconnect === true,
    seq: Number.isFinite(p.seq) ? p.seq : null,
  };
}

const gapBetween = (prev, punch) => (
  Number.isFinite(prev.mono) && Number.isFinite(punch.mono) && !punch.afterReconnect
    ? Math.max(0, Math.round(punch.mono - prev.mono))
    : Math.max(0, Math.round(punch.at - prev.at))
);

function startRun(punch) {
  return {
    startedAt: punch.at,
    lastAt: punch.at,
    lastMono: punch.mono,
    lastLocalAt: punch.localAt ?? punch.at,
    streak: 1,
    inferred: 0,
    peakForce: punch.force,
    punches: [{ at: punch.at, mono: punch.mono, gapMs: null, force: punch.force, counter: punch.counter, missed: 0, seq: punch.seq }],
  };
}

function endRun(run, endedAt, endReason, endDetail = null) {
  return { ...run, endedAt, endReason, endDetail };
}

/**
 * One punch. Returns `{ state, events }`; events are
 * `light` (under the floor), `started`, `extended` and `ended` (with `run`).
 */
export function applyPunch(state, punch, config) {
  const events = [];
  if (!punch || !(punch.force >= config.force_floor)) {
    return { state, events: [{ type: 'light', force: punch?.force ?? null }] };
  }
  const run = state.run;
  if (run) {
    const gap = gapBetween({ mono: run.lastMono, at: run.lastAt }, punch);
    const unseen = Math.max(0, punch.unseen || 0);
    let ended = null;
    // The gap is judged first: a punch that came too late is a fumble, even
    // when the ball also reset or reconnected in between.
    if (gap > config.streak_window_ms * (unseen + 1)) ended = endRun(run, run.lastAt + config.streak_window_ms, 'fumble');
    else if (punch.counterReset) ended = endRun(run, punch.at, 'interrupted', 'counter-reset');
    else if (unseen > config.max_missed_frames) ended = endRun(run, punch.at, 'interrupted', 'missed-frames');
    if (!ended) {
      const next = {
        ...run,
        lastAt: punch.at,
        lastMono: punch.mono,
        lastLocalAt: punch.localAt ?? punch.at,
        streak: run.streak + unseen + 1,
        inferred: run.inferred + unseen,
        peakForce: Math.max(run.peakForce, punch.force),
        punches: [...run.punches, { at: punch.at, mono: punch.mono, gapMs: gap, force: punch.force, counter: punch.counter, missed: unseen, seq: punch.seq }],
      };
      return { state: { run: next }, events: [{ type: 'extended', run: next, gapMs: gap, missed: unseen }] };
    }
    events.push({ type: 'ended', run: ended });
  }
  const fresh = startRun(punch);
  events.push({ type: 'started', run: fresh });
  return { state: { run: fresh }, events };
}

/**
 * How long after the last punch a frame could still extend the run: the
 * window, or longer while the ball may be reconnecting (resume_wait_ms), but
 * never past what the skip limit allows (window x (max_missed_frames + 1)).
 */
export function runHorizonMs(config) {
  const window = config.streak_window_ms;
  const extendable = window * ((config.max_missed_frames ?? 0) + 1);
  return Math.max(window, Math.min(config.resume_wait_ms ?? window, extendable));
}

/** The screen's clock: ends the run as a fumble once no frame could still extend it. */
export function applyTick(state, nowLocal, config) {
  const run = state.run;
  if (!run || nowLocal - run.lastLocalAt <= runHorizonMs(config) + config.tick_grace_ms) return { state, events: [] };
  return { state: idleState(), events: [{ type: 'ended', run: endRun(run, run.lastAt + config.streak_window_ms, 'fumble') }] };
}

/**
 * A link event from the ball. It decides nothing: the ball drops its link
 * every 7-16 s even mid-combo (2026-12-18), and silence before a drop is the
 * radio as often as the player. The next frame's counter says what happened,
 * and the clock (applyTick) ends the run if none comes.
 */
export function applyLink(state, _link, _config) {
  return { state, events: [] };
}

/** The shell ends the run (exit, player change, session end). */
export function stopRun(state, at, detail = null) {
  const run = state.run;
  if (!run) return { state, events: [] };
  return { state: idleState(), events: [{ type: 'ended', run: endRun(run, Math.max(at, run.lastAt), 'stopped', detail) }] };
}

// ── Statistics ──────────────────────────────────────────────────────────────

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const stdev = (xs) => {
  if (xs.length < 2) return null;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / xs.length);
};
const round = (x, places = 4) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 10 ** places) / 10 ** places);

/** Least-squares slope of ys over 0..n-1, and the residual spread around it. */
function linearFit(ys) {
  const n = ys.length;
  if (n < 3) return { slope: null, residualSd: null };
  const xm = (n - 1) / 2;
  const ym = mean(ys);
  let sxy = 0; let sxx = 0;
  ys.forEach((y, x) => { sxy += (x - xm) * (y - ym); sxx += (x - xm) ** 2; });
  const slope = sxy / sxx;
  const residuals = ys.map((y, x) => y - (ym + slope * (x - xm)));
  return { slope, residualSd: Math.sqrt(residuals.reduce((a, r) => a + r * r, 0) / n) };
}

/** Everything the summary, the board and the verdict read from a run. */
export function computeRunStats(run) {
  const punches = run?.punches || [];
  const forces = punches.map((p) => p.force);
  // Clean intervals only: a gap that spans inferred punches is not one interval.
  const intervals = punches.slice(1).filter((p) => !p.missed).map((p) => p.gapMs).filter(Number.isFinite);
  const gapSum = punches.slice(1).reduce((a, p) => a + (p.gapMs || 0), 0);
  const avgForce = mean(forces);
  // In log space: a swinging ball's force decays geometrically (each swing a
  // share of the last), which is a straight line here. The slope is the
  // fractional change per punch; the residual spread is how far the forces
  // stray from that smooth curve (a real fist strays a lot).
  const { slope, residualSd } = linearFit(forces.filter((f) => f > 0).map((f) => Math.log(f)));
  const intervalMean = mean(intervals);
  const intervalSd = stdev(intervals);
  return {
    streak: run?.streak || 0,
    received: punches.length,
    inferred: run?.inferred || 0,
    peakForce: forces.length ? Math.max(...forces) : null,
    avgForce: round(avgForce, 2),
    avgGapMs: run?.streak > 1 ? Math.round(gapSum / (run.streak - 1)) : null,
    durationMs: punches.length > 1 ? gapSum : 0,
    intervals: intervals.length,
    intervalCv: intervalMean ? round(intervalSd / intervalMean) : null,
    forceCv: avgForce ? round(stdev(forces) / avgForce) : null,
    forceTrend: slope !== null ? round(Math.expm1(slope)) : null,
    forceResidualCv: residualSd !== null ? round(residualSd) : null,
  };
}

/**
 * HR rise across the run: the highest reading in the second half less the
 * first reading. `series` is [{ at, bpm }] for the player's strap, run order.
 */
export function heartRateRise(series) {
  const valid = (series || []).filter((s) => Number.isFinite(s?.bpm) && s.bpm > 0);
  if (valid.length < 2) return null;
  const half = valid.slice(Math.floor(valid.length / 2));
  return Math.max(...half.map((s) => s.bpm)) - valid[0].bpm;
}

/**
 * The anti-cheat verdict. Each signal is { value, threshold, flagged }; HR is
 * null without a strap (absent, not failed). A run is suspect only when
 * `signals_required` signals flag (never one alone by default). In
 * `record-only` mode a suspect run is still `counted`; in `mark` it is
 * `unverified` until a parent verifies it.
 */
export function judgeRun(stats, hrSeries, antiCheat) {
  const ac = antiCheat || REFLEX_BALL_DEFAULTS.anti_cheat;
  const base = { mode: ac.mode, minStreak: ac.min_streak };
  if (!stats || stats.streak < ac.min_streak || stats.intervals < 2) {
    return { ...base, judged: false, signals: null, flags: [], reasons: [], suspect: false, status: 'counted' };
  }
  const rhythm = { value: stats.intervalCv, threshold: ac.interval_cv_min, flagged: stats.intervalCv !== null && stats.intervalCv < ac.interval_cv_min };
  const force = { value: stats.forceResidualCv, trend: stats.forceTrend, threshold: ac.force_residual_cv_min, flagged: stats.forceResidualCv !== null && stats.forceResidualCv < ac.force_residual_cv_min };
  let hr = null;
  const rise = heartRateRise(hrSeries);
  if (rise !== null && stats.durationMs >= ac.hr_min_run_s * 1000) {
    hr = { value: rise, threshold: ac.hr_rise_min_bpm, samples: hrSeries.length, flagged: rise < ac.hr_rise_min_bpm };
  }
  const signals = { rhythm, force, hr };
  const flags = Object.entries(signals).filter(([, s]) => s?.flagged).map(([name]) => name);
  const available = Object.values(signals).filter(Boolean).length;
  const required = Math.min(ac.signals_required, available);
  const suspect = flags.length >= required;
  const reasons = [];
  if (rhythm.flagged) reasons.push(`rhythm too regular: interval CV ${rhythm.value} < ${rhythm.threshold}`);
  if (force.flagged) reasons.push(`force too smooth: residual CV ${force.value} < ${force.threshold} (trend ${force.trend}/punch)`);
  if (hr?.flagged) reasons.push(`heart rate flat: rose ${hr.value} bpm < ${hr.threshold}`);
  return { ...base, judged: true, signals, flags, reasons, suspect, status: suspect && ac.mode === 'mark' ? 'unverified' : 'counted' };
}

// ── The saved record ────────────────────────────────────────────────────────
// One YAML file per run under the household's fitness log. Punches are a
// columnar table (one row each, as the session record keeps the ball's
// punches). Guests are never saved.

export const RUN_SCHEMA = 'reflex-ball-run/v1';
const PUNCH_FIELDS = Object.freeze(['at', 'gap_ms', 'force', 'counter', 'missed', 'seq']);
const HR_FIELDS = Object.freeze(['at', 'bpm']);
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const PERSON_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
export const SELECTED_BY = Object.freeze(['picker', 'fingerprint']);

export const snakeStats = (s) => ({
  received: s.received, inferred: s.inferred, peak_force: s.peakForce, avg_force: s.avgForce, avg_gap_ms: s.avgGapMs,
  duration_ms: s.durationMs, intervals: s.intervals, interval_cv: s.intervalCv, force_cv: s.forceCv,
  force_trend: s.forceTrend, force_residual_cv: s.forceResidualCv,
});

/** An ended engine run as a `reflex-ball-run/v1` record, verdict included. */
export function buildRunRecord({ id, run, riderId, selectedBy = 'picker', fitnessSessionId = null, equipmentId = null, hrSeries = [], config }) {
  const stats = computeRunStats(run);
  const hr = (hrSeries || []).filter((s) => Number.isFinite(s?.bpm) && s.bpm > 0);
  return {
    schema: RUN_SCHEMA,
    run: {
      id,
      started_at: new Date(run.startedAt).toISOString(),
      ended_at: new Date(run.endedAt ?? run.lastAt).toISOString(),
      streak: run.streak,
      end_reason: run.endReason,
      end_detail: run.endDetail ?? null,
      fitness_session_id: fitnessSessionId,
      equipment_id: equipmentId,
      config: { streak_window_ms: config.streak_window_ms, force_floor: config.force_floor, max_missed_frames: config.max_missed_frames },
      stats: snakeStats(stats),
      punches: { fields: [...PUNCH_FIELDS], rows: run.punches.map((p) => [p.at, p.gapMs, p.force, p.counter ?? null, p.missed || 0, p.seq ?? null]) },
      hr: hr.length ? { fields: [...HR_FIELDS], rows: hr.map((s) => [s.at, s.bpm]) } : null,
    },
    rider: { user_id: riderId, selected_by: selectedBy },
    verification: judgeRun(stats, hr, config.anti_cheat),
  };
}

/** A saved record back as an engine run (for stats and the verdict). */
export function runFromRecord(record) {
  const table = record?.run?.punches;
  const idx = Object.fromEntries((table?.fields || []).map((f, i) => [f, i]));
  const punches = (table?.rows || []).map((row) => ({
    at: row[idx.at], mono: null, gapMs: row[idx.gap_ms] ?? null, force: row[idx.force],
    counter: row[idx.counter] ?? null, missed: row[idx.missed] || 0, seq: row[idx.seq] ?? null,
  }));
  const inferred = punches.reduce((a, p) => a + p.missed, 0);
  return {
    startedAt: Date.parse(record?.run?.started_at), endedAt: Date.parse(record?.run?.ended_at),
    streak: punches.length + inferred, inferred, punches,
    peakForce: punches.length ? Math.max(...punches.map((p) => p.force)) : null,
    endReason: record?.run?.end_reason, endDetail: record?.run?.end_detail ?? null,
  };
}

/** The HR series of a saved record. */
export function hrFromRecord(record) {
  const table = record?.run?.hr;
  if (!table?.rows) return [];
  const idx = Object.fromEntries((table.fields || []).map((f, i) => [f, i]));
  return table.rows.map((row) => ({ at: row[idx.at], bpm: row[idx.bpm] }));
}

/** Structural check of a record as posted (the verdict is recomputed, never trusted). */
export function validateRunRecord(record) {
  const run = record?.run;
  if (record?.schema !== RUN_SCHEMA || !RUN_ID.test(run?.id || '')) return false;
  if (!END_REASONS.includes(run?.end_reason)) return false;
  if (!Number.isFinite(Date.parse(run?.started_at)) || !Number.isFinite(Date.parse(run?.ended_at))) return false;
  const userId = record?.rider?.user_id;
  if (typeof userId !== 'string' || !PERSON_ID.test(userId) || userId === 'guest' || userId.startsWith('device:')) return false;
  const table = run?.punches;
  if (!Array.isArray(table?.fields) || !Array.isArray(table?.rows) || !table.rows.length) return false;
  if (PUNCH_FIELDS.some((f) => !table.fields.includes(f))) return false;
  const back = runFromRecord(record);
  if (back.punches.some((p) => !Number.isFinite(p.force) || !Number.isFinite(p.at) || !Number.isInteger(p.missed) || p.missed < 0)) return false;
  // Every gap within the window for the punches it carries (the engine's own rule).
  const windowMs = Number(run.config?.streak_window_ms);
  if (!(windowMs > 0)) return false;
  if (back.punches.some((p, i) => i > 0 && !(Number.isFinite(p.gapMs) && p.gapMs >= 0 && p.gapMs <= windowMs * (p.missed + 1)))) return false;
  return Number.isInteger(run.streak) && run.streak === back.streak;
}

/**
 * Whether a run shows on boards and in history, decided when it is read, under
 * the household's current anti-cheat `mode`. Unverified and void runs never
 * show. Under `mark`, a suspect run that no parent verified is hidden too, even
 * one saved while the mode was record-only (profiling runs).
 */
export function isRunVisible(record, mode = 'record-only') {
  const v = record?.verification || {};
  if (v.status === 'unverified' || v.status === 'void') return false;
  if (mode === 'mark' && v.suspect === true && v.status !== 'verified') return false;
  return true;
}
