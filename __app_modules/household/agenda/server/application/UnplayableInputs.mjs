/**
 * Which inputs can no longer be played, for the planner's `cannot_play` mark.
 * A finding is only a source's definite "no such item" (ContentPlayability's
 * `missing`); an unreachable source, a failed check or one that does not
 * answer in time is unknown and never flagged.
 *
 * One read has one deadline (1.5 s) for all its checks. A check still
 * unanswered then is aborted and kept as unknown for a minute, so a dead
 * source costs one deadline a minute, not one per read. Settled answers are
 * kept for ten minutes, per household. At most six checks run at once, and
 * concurrent reads share a check that is under way.
 *
 * The deadline runs on the injected `after(ms, task) => cancel` (the application
 * scheduler's); without one a read waits for its checks.
 */
import { PLAYABLE_ANSWER_KEPT_MS as ANSWER_KEPT_MS, PLAYABLE_CHECKS_AT_ONCE as CHECKS_AT_ONCE, PLAYABLE_READ_DEADLINE_MS as READ_DEADLINE_MS, PLAYABLE_UNKNOWN_KEPT_MS as UNKNOWN_KEPT_MS } from '../domain/agendaPolicy.mjs';

function toMs(value) {
  return value instanceof Date ? value.getTime() : value;
}

function answerKey(householdId, input) {
  return `${householdId}|${input}`;
}

function keptFor(state) {
  return state === 'unknown' ? UNKNOWN_KEPT_MS : ANSWER_KEPT_MS;
}

/** Resolves with 'unknown' once `signal` aborts. */
function whenAborted(signal) {
  return new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve('unknown'), { once: true });
  });
}

export class UnplayableInputs {
  constructor({ playability, clock = () => Date.now(), logger = null, timeoutMs = READ_DEADLINE_MS, after = null }) {
    this.playability = playability;
    this.after = typeof after === 'function' ? after : null;
    this.clock = clock;
    this.logger = logger;
    this.timeoutMs = timeoutMs;
    this.answers = new Map();
    this.checks = new Map();
    this.waiting = [];
    this.running = 0;
  }

  /** A Set of the given inputs found missing, for one household. */
  async find(inputs, { householdId = '' } = {}) {
    if (!this.playability) {
      return new Set();
    }
    this.dropExpired();
    const distinct = [...new Set(inputs.filter((input) => typeof input === 'string' && input))];
    const states = new Map();
    const asked = [];
    for (const input of distinct) {
      const key = answerKey(householdId, input);
      const kept = this.answers.get(key)?.state;
      if (kept) {
        states.set(input, kept);
      } else {
        asked.push({ input, key, check: this.checkFor(key, input) });
      }
    }
    await this.untilAnsweredOrDeadline(asked);
    for (const { input, key, check } of asked) {
      states.set(input, check.state ?? this.giveUp(key, check));
    }
    return new Set(distinct.filter((input) => states.get(input) === 'missing'));
  }

  async untilAnsweredOrDeadline(asked) {
    if (!asked.length) {
      return;
    }
    const answered = Promise.all(asked.map(({ check }) => check.done));
    if (!this.after) {
      await answered;
      return;
    }
    let cancel = null;
    const deadline = new Promise((resolve) => { cancel = this.after(this.timeoutMs, resolve); });
    await Promise.race([answered, deadline]);
    cancel?.();
  }

  dropExpired() {
    const now = toMs(this.clock());
    for (const [key, kept] of this.answers) {
      if (now - kept.at > keptFor(kept.state)) {
        this.answers.delete(key);
      }
    }
  }

  /** The check under way for this key, or a new one queued behind the others. */
  checkFor(key, input) {
    const current = this.checks.get(key);
    if (current) {
      return current;
    }
    const check = { key, input, controller: new AbortController(), state: null };
    check.done = new Promise((resolve) => {
      check.settle = resolve;
    });
    this.checks.set(key, check);
    this.waiting.push(check);
    this.pump();
    return check;
  }

  pump() {
    while (this.running < CHECKS_AT_ONCE && this.waiting.length) {
      const check = this.waiting.shift();
      this.running += 1;
      this.run(check).finally(() => {
        this.running -= 1;
        this.pump();
      });
    }
  }

  async run(check) {
    const { signal } = check.controller;
    if (signal.aborted) {
      return;
    }
    const state = await Promise.race([this.ask(check.input, signal), whenAborted(signal)]);
    this.settle(check, state);
  }

  async ask(input, signal) {
    try {
      const answer = await this.playability.canPlay(input, { signal });
      return answer?.state ?? 'unknown';
    } catch (error) {
      this.logger?.debug?.('agenda.table.playability_unknown', { input, reason: error?.message });
      return 'unknown';
    }
  }

  settle(check, state) {
    if (check.state) {
      return;
    }
    check.state = state;
    if (this.checks.get(check.key) === check) {
      this.checks.delete(check.key);
    }
    this.answers.set(check.key, { at: toMs(this.clock()), state });
    check.settle(state);
  }

  /** A check past the read's deadline: aborted, dropped from the queue, kept as unknown. */
  giveUp(key, check) {
    this.logger?.debug?.('agenda.table.playability_timeout', { input: check.input });
    check.controller.abort();
    this.waiting = this.waiting.filter((queued) => queued !== check);
    this.settle(check, 'unknown');
    return 'unknown';
  }
}
