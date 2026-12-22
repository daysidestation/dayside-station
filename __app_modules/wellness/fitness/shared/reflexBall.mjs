// Reflex Ball: the round/streak engine and the anti-cheat math. Pure: no
// clock, no I/O. The browser runs the engine on live punches; the server
// recomputes the verdict from a saved run's punches with its own config, so a
// run's status never rests on what the browser claimed.
//
// The ball's hit counter is the count. A round starts on the first hit and
// lasts until the player stops (`round_idle_ms` with no hit); its `hits` are
// every hit the ball counted, including frames the radio lost around a link
// drop (the counter steps by more than one). Inside a round, a streak (a
// "run") goes on while hits keep coming within `streak_window_ms` of each
// other, judged per hit: gap / (lost + 1). A longer gap breaks the streak (a
// `fumble`) and the next streak starts on that hit; play never stops for it.
// A link drop or a ball restart decides nothing. The shell ending a round
// mid-streak is `stopped`.
//
// A hit made while the link is down reaches the bridge only once the link is
// back (1.2-2.1 s after the drop, 2026-12-18), so the first frame after a
// reconnect is late. The outage (drop to reconnect), when the drop came after
// the streak's last hit and within `streak_window_ms` of it, does not count
// against the streak, up to `LINK_GRACE_MAX_MS`. The outage is the only time the player could not be
// heard; with no reconnect time known, nothing is forgiven.
//
// Measured 2026-12-18 (108 hits, one adult): rhythm gaps 0.3-1.7 s, none in
// 1.75-2.0 s, breaks 2.0-3.8 s, stops past 4.8 s.

/** The most link-down time forgiven for one hit: a long real pause still breaks a streak. */
export const LINK_GRACE_MAX_MS = 3000;

export const END_REASONS = Object.freeze(['fumble', 'stopped', 'interrupted']);
export const ANTI_CHEAT_MODES = Object.freeze(['record-only', 'mark']);

export const REFLEX_BALL_DEFAULTS = Object.freeze({
  /** Equipment id of the ball; null = the first `punching_ball` equipment. */
  equipment_id: null,
  /** The longest gap per hit that keeps a streak: the gap in real play (2026-12-18). */
  streak_window_ms: 2000,
  /** Raw force units under which a frame is not a hit. 0: every hit the ball counts counts. */
  force_floor: 0,
  /** No hit for this long and the player has stopped: the round is over. */
  round_idle_ms: 6000,
  /** Extra wait once the ball's link dropped since the last hit: the hits it counted meanwhile arrive after it reconnects. */
  link_wait_ms: 6000,
  /** Relay jitter allowed before the screen's clock ends a round. */
  tick_grace_ms: 250,
  /** How long the round summary stays before Ready. */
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
    round_idle_ms: positive(src.round_idle_ms, d.round_idle_ms),
    link_wait_ms: nonNegative(src.link_wait_ms, d.link_wait_ms),
    tick_grace_ms: nonNegative(src.tick_grace_ms, d.tick_grace_ms),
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

/** No round in hand. */
export function idleState() { return { round: null, run: null }; }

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
    // A restarted ball's counter says nothing about what was lost.
    unseen: p.counterReset === true ? 0 : (Number.isFinite(p.unseen) ? Math.max(0, p.unseen) : 0),
    counterReset: p.counterReset === true,
    afterReconnect: p.afterReconnect === true,
    // When the link dropped and came back before this frame (newer bridges stamp both on the frame).
    linkDownAt: p.afterReconnect === true && Number.isFinite(Date.parse(p.disconnectedAt)) ? Date.parse(p.disconnectedAt) : null,
    linkUpAt: p.afterReconnect === true && Number.isFinite(Date.parse(p.reconnectedAt)) ? Date.parse(p.reconnectedAt) : null,
    seq: Number.isFinite(p.seq) ? p.seq : null,
  };
}

const gapBetween = (prev, punch) => (
  Number.isFinite(prev.mono) && Number.isFinite(punch.mono) && !punch.afterReconnect
    ? Math.max(0, Math.round(punch.mono - prev.mono))
    : Math.max(0, Math.round(punch.at - prev.at))
);

/**
 * How much of a late hit's gap is forgiven: how long the link was down, from
 * the drop to the reconnect, capped. The drop must come after the streak's
 * last hit and within the window of it: a streak already broken by the
 * silence heard before the drop stays broken. The two times come on the frame
 * from newer bridges, else from the link events; all are the bridge's clock,
 * as `at` is. Only a frame marked after a reconnect gets any, and none
 * without a reconnect time. Returns { graceMs, downMs } (downMs: the drop's
 * offset from the last hit, null when no grace).
 */
function linkGrace(round, run, punch, config) {
  const none = { graceMs: 0, downMs: null };
  if (!punch.afterReconnect) return none;
  const fromFrame = Number.isFinite(punch.linkDownAt);
  const downAt = fromFrame ? punch.linkDownAt : round.linkDownAt;
  const upAt = fromFrame ? punch.linkUpAt : round.linkUpAt;
  if (!Number.isFinite(downAt) || !Number.isFinite(upAt) || downAt <= run.lastAt || downAt > punch.at || upAt < downAt) return none;
  const downMs = Math.round(downAt - run.lastAt);
  if (downMs > config.streak_window_ms) return none;
  const graceMs = Math.min(Math.round(Math.min(upAt, punch.at) - downAt), LINK_GRACE_MAX_MS);
  return graceMs > 0 ? { graceMs, downMs } : none;
}

function startRun(punch) {
  return {
    startedAt: punch.at,
    lastAt: punch.at,
    lastMono: punch.mono,
    lastLocalAt: punch.localAt ?? punch.at,
    streak: 1,
    inferred: 0,
    peakForce: punch.force,
    punches: [{ at: punch.at, mono: punch.mono, gapMs: null, force: punch.force, counter: punch.counter, missed: 0, seq: punch.seq, linkGraceMs: 0, linkDownMs: null }],
  };
}

function endRun(run, endedAt, endReason, endDetail = null) {
  return { ...run, endedAt, endReason, endDetail };
}

function startRound(punch, run) {
  return {
    startedAt: punch.at, lastAt: punch.at, lastLocalAt: punch.localAt ?? punch.at,
    hits: 1, streaks: 1, bestStreak: 1, best: run, peakForce: punch.force,
    marks: [{ at: punch.at, force: punch.force, streak: 1, unseen: 0 }],
  };
}

/** One more hit on the round's timeline: when, how hard, in which streak (from 1), and the hits lost just before it. */
const marked = (round, punch, streak) => [...round.marks, { at: punch.at, force: punch.force, streak, unseen: punch.unseen || 0 }];

/** The round with `run` (in progress or just ended) weighed for its best streak. */
function weigh(round, run) {
  if (round.best && round.best !== run && round.best.streak >= run.streak) return round;
  return { ...round, best: run, bestStreak: Math.max(round.bestStreak, run.streak) };
}

/**
 * One hit. Returns `{ state, events }`; events are `light` (under the force
 * floor), `round-started`, `started` (a streak), `extended`, and `ended` (a
 * streak broke: `run` ended as a fumble; the hit starts the next streak).
 */
export function applyPunch(state, punch, config) {
  if (!punch || !(punch.force >= config.force_floor)) {
    return { state, events: [{ type: 'light', force: punch?.force ?? null }] };
  }
  const { round, run } = state;
  if (!round || !run) {
    const fresh = startRun(punch);
    const nextRound = startRound(punch, fresh);
    return { state: { round: nextRound, run: fresh }, events: [{ type: 'round-started', round: nextRound }, { type: 'started', run: fresh, round: nextRound }] };
  }
  const gap = gapBetween({ mono: run.lastMono, at: run.lastAt }, punch);
  const unseen = punch.unseen || 0;
  const hits = unseen + 1;
  const counted = {
    ...round, lastAt: punch.at, lastLocalAt: punch.localAt ?? punch.at,
    hits: round.hits + hits, peakForce: Math.max(round.peakForce, punch.force), linkDown: false, linkDownAt: null, linkUpAt: null,
  };
  const { graceMs, downMs } = linkGrace(round, run, punch, config);
  if (gap <= config.streak_window_ms * hits + graceMs) {
    const next = {
      ...run,
      lastAt: punch.at,
      lastMono: punch.mono,
      lastLocalAt: punch.localAt ?? punch.at,
      streak: run.streak + hits,
      inferred: run.inferred + unseen,
      peakForce: Math.max(run.peakForce, punch.force),
      punches: [...run.punches, { at: punch.at, mono: punch.mono, gapMs: gap, force: punch.force, counter: punch.counter, missed: unseen, seq: punch.seq, linkGraceMs: graceMs, linkDownMs: downMs }],
    };
    const nextRound = weigh({ ...counted, marks: marked(round, punch, round.streaks) }, next);
    return { state: { round: nextRound, run: next }, events: [{ type: 'extended', run: next, round: nextRound, gapMs: gap, missed: unseen }] };
  }
  // The streak broke. Lost frames across the break count as hits, but not
  // toward either streak (when they landed is unknown).
  const ended = endRun(run, run.lastAt + config.streak_window_ms, 'fumble');
  const fresh = startRun(punch);
  // The round's best may be this streak as it stood unended: keep the ended
  // copy (with its end reason), or its save is refused.
  const settled = { ...counted, streaks: round.streaks + 1, marks: marked(round, punch, round.streaks + 1), best: round.best === run ? ended : round.best };
  const nextRound = weigh(weigh(settled, ended), fresh);
  return {
    state: { round: nextRound, run: fresh },
    events: [{ type: 'ended', run: ended, round: nextRound }, { type: 'started', run: fresh, round: nextRound }],
  };
}

function endRound(state, endedAt, run) {
  const round = weigh(state.round, run);
  return { ...round, endedAt, best: round.best === state.run ? run : round.best };
}

/** The screen's clock: once `round_idle_ms` passes with no hit, the player has stopped. */
export function applyTick(state, nowLocal, config) {
  const { round, run } = state;
  const limit = config.round_idle_ms + (round?.linkDown ? config.link_wait_ms : 0) + config.tick_grace_ms;
  if (!round || !run || nowLocal - round.lastLocalAt <= limit) return { state, events: [] };
  const ended = endRun(run, run.lastAt + config.streak_window_ms, 'fumble');
  const done = endRound(state, round.lastAt, ended);
  return { state: idleState(), events: [{ type: 'ended', run: ended, round: done }, { type: 'round-ended', round: done }] };
}

/**
 * A link event from the ball. It ends nothing: the ball drops its link every
 * 7-38 s even mid-combo (2026-12-18), and its counter says afterwards how many
 * hits landed meanwhile. Once the link has dropped, the round clock waits
 * longer until the next hit (the first frame after a reconnect comes ~0.5 s
 * later, so reconnecting alone does not cut the wait short). `link.at`, the
 * bridge's time of the drop and of the reconnect, is kept for the next hit's
 * link grace; the latest drop wins, since the link was up before it.
 */
export function applyLink(state, link, _config) {
  const { round } = state;
  if (!round) return { state, events: [] };
  const at = Number.isFinite(link?.at) ? link.at : null;
  if (link?.event === 'disconnected') {
    return { state: { ...state, round: { ...round, linkDown: true, linkDownAt: at, linkUpAt: null } }, events: [] };
  }
  if (link?.event === 'connected' && Number.isFinite(round.linkDownAt) && at !== null && at >= round.linkDownAt) {
    return { state: { ...state, round: { ...round, linkUpAt: at } }, events: [] };
  }
  return { state, events: [] };
}

/** The shell ends the round (exit, player change, End key, session end). */
export function stopRun(state, at, detail = null) {
  const { round, run } = state;
  if (!round || !run) return { state, events: [] };
  const ended = endRun(run, Math.max(at, run.lastAt), 'stopped', detail);
  const done = endRound(state, Math.max(at, round.lastAt), ended);
  return { state: idleState(), events: [{ type: 'ended', run: ended, round: done }, { type: 'round-ended', round: done }] };
}

// ── Frames and rehearsals ───────────────────────────────────────────────────

/**
 * The relay can deliver a frame twice: a (bootId, seq) equal to the last one
 * seen counts once. A sequence that goes backwards under the same boot started
 * over (the relay restarted): it becomes the new key, reported as `reset`.
 */
export function dedupeFrame(seen, msg) {
  const seq = msg?.data?.punch?.seq;
  if (!Number.isFinite(seq)) return { fresh: true, reset: null };
  const bootId = msg?.bootId ?? 'boot';
  const last = seen.get(bootId);
  if (last === seq) return { fresh: false, reset: null };
  seen.set(bootId, seq);
  return { fresh: true, reset: last != null && seq < last ? { bootId, from: last, to: seq } : null };
}

/** How often the screen's clock checks whether the player has stopped. */
export const REFLEX_BALL_TICK_MS = 50;

/**
 * After a round ends on the clock, a swing that lands this soon is the end of
 * the last round, not the start of the next: the round-over card drops it.
 */
export const OVER_GUARD_MS = 1000;

/**
 * Count recorded `ble_punching_ball` frames with the live game's own
 * functions, in a state of its own. Time comes from the frames, so a replay
 * sent in a burst counts the same as one played at the ball's pace.
 *
 * Wherever the recording leaves room to guess, the rehearsal takes the
 * stricter reading, so it never counts more kindly than the live screen:
 * - The clock is checked just before each hit lands, and before each recorded
 *   link frame at that frame's own time (`data.at`), so a drop that came after
 *   the round ran out rescues nothing.
 * - A frame marked `afterReconnect` with no recorded link frames means the
 *   link dropped at some unknown time. The drop is assumed (and counted in
 *   `assumedDrops`) only when the gap since the last hit could not have ended
 *   the round anyway; past that, the round ends as if the screen had not heard
 *   of the drop yet.
 * - A punch within the round-over guard of a round's end is dropped, as the
 *   round-over card drops it, counting the end at the latest tick the screen
 *   could have taken to notice it.
 *
 * The result: `frames` (distinct punch frames received, light and dropped
 * ones included), `lightFrames` (under the force floor), `guardedFrames`
 * (dropped by the round-over guard), `assumedDrops`, `rounds`, and the
 * `hits` and `bestStreak` of the round with the most hits.
 */
export function createRehearsal(config) {
  const seen = new Map();
  const shortLimit = config.round_idle_ms + config.tick_grace_ms;
  let state = idleState();
  let frames = 0;
  let lightFrames = 0;
  let guardedFrames = 0;
  let assumedDrops = 0;
  let sawLink = false;
  let overAt = null;
  const rounds = [];
  const tickTo = (at) => {
    const { round } = state;
    if (!round || !Number.isFinite(at)) return;
    const limit = config.round_idle_ms + (round.linkDown ? config.link_wait_ms : 0) + config.tick_grace_ms;
    const out = applyTick(state, at, config);
    state = out.state;
    for (const e of out.events) {
      if (e.type !== 'round-ended') continue;
      rounds.push(e.round);
      overAt = round.lastLocalAt + limit;
    }
  };
  return {
    frame(msg) {
      const event = msg?.data?.event;
      if (event === 'connected' || event === 'disconnected') {
        sawLink = true;
        const at = Date.parse(msg.data.at);
        tickTo(at);
        state = applyLink(state, { event, at }, config).state;
        return;
      }
      if (!dedupeFrame(seen, msg).fresh) return;
      const punch = punchFromPayload(msg, Date.parse(msg?.data?.punch?.receivedAt));
      if (!punch || !Number.isFinite(punch.at)) return;
      frames += 1;
      if (punch.afterReconnect && !sawLink && state.round && !state.round.linkDown
        && punch.at - state.round.lastLocalAt <= shortLimit) {
        state = applyLink(state, { event: 'disconnected' }, config).state;
        assumedDrops += 1;
      }
      tickTo(punch.at - 1);
      if (!state.round && overAt != null && punch.at < overAt + REFLEX_BALL_TICK_MS + OVER_GUARD_MS) {
        guardedFrames += 1;
        return;
      }
      const out = applyPunch(state, punch, config);
      state = out.state;
      if (out.events.some((e) => e.type === 'light')) lightFrames += 1;
    },
    /** Let the round's clock run out, then report the round with the most hits. */
    finish() {
      if (state.round) tickTo(state.round.lastLocalAt + config.round_idle_ms + config.link_wait_ms + config.tick_grace_ms + 1);
      const best = rounds.reduce((a, r) => (r.hits > (a?.hits ?? -1) ? r : a), null);
      return {
        frames, lightFrames, guardedFrames, assumedDrops, rounds: rounds.length,
        hits: best?.hits ?? 0, bestStreak: best?.bestStreak ?? 0,
      };
    },
  };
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
const PUNCH_FIELDS = Object.freeze(['at', 'gap_ms', 'force', 'counter', 'missed', 'seq', 'link_grace_ms', 'link_down_ms']);
// Records saved before the link grace have no `link_grace_ms` (reads as 0) and
// no `link_down_ms` (reads as null).
const REQUIRED_PUNCH_FIELDS = Object.freeze(['at', 'gap_ms', 'force', 'counter', 'missed', 'seq']);
const HR_FIELDS = Object.freeze(['at', 'bpm']);
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const PERSON_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
export const SELECTED_BY = Object.freeze(['picker', 'fingerprint']);

export const snakeStats = (s) => ({
  received: s.received, inferred: s.inferred, peak_force: s.peakForce, avg_force: s.avgForce, avg_gap_ms: s.avgGapMs,
  duration_ms: s.durationMs, intervals: s.intervals, interval_cv: s.intervalCv, force_cv: s.forceCv,
  force_trend: s.forceTrend, force_residual_cv: s.forceResidualCv,
});

/**
 * A round's best streak as a `reflex-ball-run/v1` record, verdict included.
 * `round` (optional) adds what the ball counted across the whole round.
 */
export function buildRunRecord({ id, run, round = null, riderId, selectedBy = 'picker', fitnessSessionId = null, equipmentId = null, hrSeries = [], config }) {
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
      config: { streak_window_ms: config.streak_window_ms, force_floor: config.force_floor, round_idle_ms: config.round_idle_ms },
      stats: snakeStats(stats),
      punches: { fields: [...PUNCH_FIELDS], rows: run.punches.map((p) => [p.at, p.gapMs, p.force, p.counter ?? null, p.missed || 0, p.seq ?? null, p.linkGraceMs || 0, p.linkDownMs ?? null]) },
      hr: hr.length ? { fields: [...HR_FIELDS], rows: hr.map((s) => [s.at, s.bpm]) } : null,
    },
    round: round ? {
      hits: round.hits,
      streaks: round.streaks,
      started_at: new Date(round.startedAt).toISOString(),
      ended_at: new Date(round.endedAt ?? round.lastAt).toISOString(),
      duration_ms: Math.max(0, Math.round((round.endedAt ?? round.lastAt) - round.startedAt)),
    } : null,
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
    linkGraceMs: idx.link_grace_ms === undefined ? 0 : (row[idx.link_grace_ms] ?? 0),
    linkDownMs: idx.link_down_ms === undefined ? null : (row[idx.link_down_ms] ?? null),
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
  if (REQUIRED_PUNCH_FIELDS.some((f) => !table.fields.includes(f))) return false;
  const back = runFromRecord(record);
  if (back.punches.some((p) => !Number.isFinite(p.force) || !Number.isFinite(p.at) || !Number.isInteger(p.missed) || p.missed < 0)) return false;
  const windowMs = Number(run.config?.streak_window_ms);
  if (!(windowMs > 0)) return false;
  // Link grace: whole ms, at most the cap. Any grace needs the drop's offset
  // from the previous hit, within the window, with the outage after it inside
  // the gap (the engine's own rule).
  if (back.punches.some((p) => !Number.isInteger(p.linkGraceMs) || p.linkGraceMs < 0 || p.linkGraceMs > LINK_GRACE_MAX_MS
    || (p.linkGraceMs > 0 && !(Number.isInteger(p.linkDownMs) && p.linkDownMs > 0 && p.linkDownMs <= windowMs
      && Number.isFinite(p.gapMs) && p.linkDownMs + p.linkGraceMs <= p.gapMs)))) return false;
  // Every gap within the window for the punches it carries, plus its link grace.
  if (back.punches.some((p, i) => i > 0 && !(Number.isFinite(p.gapMs) && p.gapMs >= 0 && p.gapMs <= windowMs * (p.missed + 1) + p.linkGraceMs))) return false;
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
