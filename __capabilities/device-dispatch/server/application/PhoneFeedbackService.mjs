/**
 * Owns the indicator for each phone reader. Handset activity owns it until
 * submission, then the dispatch identified by that session owns it.
 */
const DEFAULT_CONFIRMATION_TIMEOUT_MS = 120_000;
const DEFAULT_CUE_DURATION_MS = 2_000;
const FAILED_PROGRESS = new Set(['failed', 'timeout']);
/**
 * What confirms each content action. `started`: the target must report this
 * dispatch playing (`play`, and `queue`, which replaces what plays and starts
 * it). `accepted`: the target acknowledging the request is the whole result
 * (`play-next` lines the item up behind what is playing, so no start follows).
 * A delivery that says no playback report will follow is confirmed by its
 * acknowledgement too, so it never ends in a false failure at the deadline.
 * Without an acknowledgement there is no evidence: every action then waits
 * for a playback report or the deadline.
 */
const CONFIRMATION_BY_ACTION = { play: 'started', queue: 'started', 'play-next': 'accepted' };

export class PhoneFeedbackService {
  #readers; #gateway; #scheduler; #logger;
  #sessions = new Map();

  constructor({ triggerConfig, actuationGateway, scheduler, logger = console }) {
    this.#readers = triggerConfig?.phone?.locations ?? {};
    this.#gateway = actuationGateway;
    this.#scheduler = scheduler;
    this.#logger = logger;
  }

  stop() {
    for (const session of this.#sessions.values()) session.cancelTimer?.();
    this.#sessions.clear();
  }

  handleActivity(location, { type, sessionId, digitCount }) {
    if (!sessionId || !Object.hasOwn(this.#readers, location)) return;
    const feedback = this.#readers[location].feedback;
    if (!feedback || !Object.values(feedback).some((value) => typeof value === 'string') ||
        !this.#gateway?.invokeHomeAction) return;

    let session = this.#sessions.get(location);
    if (session?.id !== sessionId) {
      if (type !== 'off_hook' && type !== 'submitted') return;
      session?.cancelTimer?.();
      session = {
        id: sessionId,
        feedback,
        phase: 'handset',
        digitCount: 0,
        cueNumber: 0,
        confirmationTimeoutMs: feedback.confirmation_timeout_ms ?? DEFAULT_CONFIRMATION_TIMEOUT_MS,
        cueDurationMs: feedback.cue_duration_ms ?? DEFAULT_CUE_DURATION_MS,
      };
      this.#sessions.set(location, session);
    }
    if (session.phase !== 'handset') return;
    session.digitCount = digitCount;

    switch (type) {
      case 'off_hook':
      case 'dial_tone':
      case 'digit':
        this.#cue(location, session, type);
        break;
      case 'submitted':
        session.phase = 'submitted';
        this.#cue(location, session, type);
        session.cancelTimer = this.#scheduler.after(session.confirmationTimeoutMs, () => {
          this.#finish(location, session, 'failure');
        });
        break;
      case 'on_hook':
        this.#clear(location, session, session.feedback.on_hook ? 'on_hook' : 'clear');
        break;
    }
  }

  handleResolved(location, sessionId, { dispatchId, target, action, kind }) {
    const session = this.#sessions.get(location);
    if (session?.id !== sessionId || session.phase !== 'submitted') return;
    if (kind !== 'content' || !Object.hasOwn(CONFIRMATION_BY_ACTION, action)) return;
    session.phase = 'validating';
    session.confirmation = CONFIRMATION_BY_ACTION[action];
    session.dispatchId = dispatchId;
    session.target = target;
    this.#cue(location, session, 'loading', session.confirmationTimeoutMs);
  }

  handleContentFound(location, sessionId, { dispatchId }) {
    const session = this.#sessions.get(location);
    if (session?.id !== sessionId || session.phase !== 'validating' || session.dispatchId !== dispatchId) return;
    session.phase = 'awaiting-playback';
    this.#cue(location, session, 'connecting', session.confirmationTimeoutMs);
  }

  handleOutcome(location, sessionId, result) {
    const session = this.#sessions.get(location);
    if (session?.id !== sessionId || session.phase === 'handset') return;

    const outcome = result?.phoneOutcome;
    if (outcome?.status === 'cancelled' || outcome?.reason === 'cancelled' || result?.dispatch?.cancelled) {
      if (session.phase !== 'terminal') this.#clear(location, session);
      return;
    }
    if (result?.ok !== true || result.debounced || outcome?.status === 'refused') {
      this.#finish(location, session, 'failure');
    } else if (outcome?.status === 'executed') {
      this.#finish(location, session, 'success');
    } else if (outcome?.status === 'delivered' && outcome.accepted === true && session.confirmation
      && (session.confirmation === 'accepted' || outcome.playbackReport === 'none')) {
      this.#finish(location, session, 'success');
    }
    // Any other delivery leaves the indicator awaiting real playback.
  }

  handleProgress(target, { dispatchId, phase }) {
    if (!target || !dispatchId) return;
    for (const [location, session] of this.#sessions) {
      if (session.target !== target || session.dispatchId !== dispatchId) continue;
      if (session.phase !== 'validating' && session.phase !== 'awaiting-playback') continue;
      if (phase === 'started') {
        this.#finish(location, session, 'success');
      } else if (FAILED_PROGRESS.has(phase)) {
        this.#finish(location, session, 'failure');
      }
    }
  }

  #finish(location, session, outcome) {
    if (this.#sessions.get(location) !== session || session.phase === 'terminal') return;
    session.phase = 'terminal';
    session.cancelTimer?.();
    this.#cue(location, session, outcome, session.cueDurationMs);
    session.cancelTimer = this.#scheduler.after(session.cueDurationMs, () => this.#clear(location, session));
  }

  #clear(location, session, hook = 'clear') {
    if (this.#sessions.get(location) !== session) return;
    session.cancelTimer?.();
    this.#sessions.delete(location);
    this.#cue(location, session, hook);
  }

  #cue(location, session, hook, expiresAfterMs) {
    const script = session.feedback[hook];
    if (!script) return;
    const digitCount = session.digitCount;
    const signature = JSON.stringify([script, hook, digitCount, expiresAfterMs]);
    if (session.lastCue === signature) return;
    session.lastCue = signature;
    const variables = {
      cue: hook,
      cue_id: `${session.id}:${++session.cueNumber}`,
      digit_count: digitCount,
      ...(expiresAfterMs === undefined ? {} : { expires_after_ms: expiresAfterMs }),
    };
    const failed = (error) => this.#logger.warn?.('phone.feedback.script_failed', { location, hook, script, error });

    // Request initiation is ordered by the handset and dispatch events.
    // A started Home Assistant request never delays the next cue or playback.
    try {
      Promise.resolve(this.#gateway.invokeHomeAction('script.turn_on', script, { variables }))
        .then((receipt) => {
          if (receipt?.ok === false) failed(receipt.error ?? null);
        }, (error) => failed(error?.message ?? String(error)));
    } catch (error) {
      failed(error?.message ?? String(error));
    }
  }
}
