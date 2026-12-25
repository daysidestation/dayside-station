/**
 * Is a kiosk as locked as the household expects, and is it time to tell someone?
 *
 * Pure rules, no clock and no network. `judgeLock` reads one answer of the kiosk's `GET /lockdown`;
 * `advanceLock` adds it to what is known about that kiosk and says which push is due, if any. The caller
 * sends the push and records it with `lockPushSent`, so a push that nobody received stays due.
 *
 * States: 'locked', 'not-locked', 'unlocked-on-purpose' (it locks itself again), 'unknown' (no answer),
 * 'cannot-watch' (it answers, but will not say).
 */

import { pushData } from '#domains/notification/push/pushText.mjs';

export const LOCK_LEVELS = Object.freeze(['owner', 'app']);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A result has to repeat this often before anyone is told. */
export const RESULTS_IN_A_ROW = 3;
/** One timed unlock after another, for this long, is a kiosk nobody is locking. */
export const LONGEST_UNLOCK_MS = 2 * HOUR;
/** A release someone asked for is work in progress for this long. */
export const REQUESTED_RELEASE_GRACE_MS = 24 * HOUR;
export const SILENT_AFTER_MS = 24 * HOUR;
export const REMIND_EVERY_MS = 24 * HOUR;

/** The words the kiosk app keeps for a release that was asked for (its other releases are its own doing). */
const REQUESTED_RELEASE = 'released by request';

const words = value => (typeof value === 'string' && value.trim() ? value.trim() : null);
const sentence = text => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`;

/** Why the kiosk let go of its full lock, in plain words. */
function holdText(hold) {
  const crashes = /^crash loop: (\d+) starts in a row/.exec(hold);
  if (crashes) return `Its app restarted ${crashes[1]} times in a row and released the lock.`;
  if (hold === REQUESTED_RELEASE) return 'Someone released the full lock.';
  return `It released the full lock: ${sentence(hold)}`;
}

const notLocked = (reason, text, more = {}) => ({ state: 'not-locked', reason, text, ...more });

/**
 * @param {object} read
 * @param {object} [read.answer] the kiosk's own answer
 * @param {'silent'|'refused'|'missing'|'not-set-up'} [read.failure] why there is no answer
 * @param {string} read.expected 'owner' or 'app'
 * @param {number} read.now epoch ms
 * @returns {{state: string, reason?: string, text?: string, fix?: 'resume'|'update'|'pair', requested?: boolean, until?: number}}
 */
export function judgeLock({ answer = null, failure = null, expected, now }) {
  const cannot = (reason, text, more = {}) => ({ state: 'cannot-watch', reason, text, ...more });
  if (!LOCK_LEVELS.includes(expected)) return cannot('bad-level', 'Its expected_lock setting must be owner or app.');
  if (failure === 'refused') return cannot('refused', 'It refused our key, so it has to be paired again.', { fix: 'pair' });
  if (failure === 'missing') return cannot('missing', 'Its app is too old to say whether it is locked.', { fix: 'update' });
  if (failure === 'not-set-up') return cannot('not-set-up', 'Its address or key is not set up.', { fix: 'pair' });
  if (failure || typeof answer?.locked !== 'boolean') {
    return { state: 'unknown', reason: failure ? 'silent' : 'unreadable', text: failure ? 'It is not answering.' : 'Its answer could not be read.' };
  }

  const relockAt = Number(answer.relockAtMs) || 0;
  if (!answer.locked) {
    if (relockAt > now) return { state: 'unlocked-on-purpose', reason: 'timed', text: 'Unlocked for now. It locks itself again.', until: relockAt };
    if (relockAt) return notLocked('relock-late', 'Its timed unlock ended, but it did not lock again.');
    if (answer.enabled === false) return notLocked('switched-off', 'Its lock is switched off in its settings.');
    if (answer.required === false) return notLocked('not-required', 'Its installed app is not set to lock.');
    return notLocked('unlocked', 'It was unlocked and stays that way until someone locks it.');
  }
  if (answer.watcher !== 'running') return notLocked('watcher', 'The part of its app that keeps it locked has stopped.');
  if (expected === 'owner') {
    const hold = words(answer.ownerHold);
    if (hold) return notLocked('released', holdText(hold), { fix: 'resume', ...(hold === REQUESTED_RELEASE ? { requested: true } : {}) });
    const modeError = words(answer.modeError);
    if (answer.deviceOwner === false) return notLocked('not-owner', 'Its app no longer controls the device.');
    if (modeError) return notLocked('mode', `Its full lock is not on: ${sentence(modeError)}`);
    if (answer.mode !== 'owner') return notLocked('mode', 'It uses the weaker lock instead of the full one.');
    // Only app versions from before 2026-12-24 say this (a rolled-back one, say).
    const refused = answer.ownerRefused;
    if (Array.isArray(refused) ? refused.length : refused && typeof refused === 'object' ? Object.keys(refused).length : words(refused)) {
      return notLocked('old-app', 'This version of its app will not lock fully.', { fix: 'update' });
    }
    const ownerError = words(answer.ownerError);
    if (ownerError) return notLocked('owner-error', `Setting the full lock failed: ${sentence(ownerError)}`);
    // With the screen off nothing of ours is in front, and the task lock is rightly down.
    if (answer.kioskInForeground === true && answer.lockTaskActive === false) {
      return notLocked('task', 'Its screen is showing without the full lock.');
    }
  }
  return { state: 'locked' };
}

const BAD = new Set(['not-locked', 'cannot-watch']);

/**
 * What is known about a kiosk after one more judgement, and the push that is due.
 * `alerted` is what someone was last told and has not been told is over.
 * @returns {{record: object, due: null|'alert'|'reminder'|'silent'|'locked-again'}}
 */
export function advanceLock(before, judged, now) {
  const was = before ?? {};
  const record = { ...was, checkedAt: now };
  let seen = judged;

  if (judged.state === 'unknown') record.silentSince = was.silentSince ?? now;
  else {
    record.silentSince = null;
    if (judged.state === 'unlocked-on-purpose') {
      record.unlockedSince = was.unlockedSince ?? now;
      if (now - record.unlockedSince > LONGEST_UNLOCK_MS) {
        seen = notLocked('unlocked-long', 'It has been unlocked for more than two hours, one timed unlock after another.');
      }
    } else record.unlockedSince = null;
    record.releasedSince = judged.requested ? was.releasedSince ?? now : null;
  }

  if (BAD.has(seen.state)) {
    // Three of the same kind: one refusal between two unlocked answers proves neither.
    record.bad = was.badState === seen.state ? Math.min((was.bad ?? 0) + 1, RESULTS_IN_A_ROW) : 1;
    record.badState = seen.state;
    record.good = 0;
  } else if (seen.state === 'locked') {
    record.good = Math.min((was.good ?? 0) + 1, RESULTS_IN_A_ROW);
    record.bad = 0;
    record.badState = null;
  }

  if (was.state !== seen.state || was.reason !== (seen.reason ?? null)) record.since = now;
  Object.assign(record, { state: seen.state, reason: seen.reason ?? null, text: seen.text ?? null, fix: seen.fix ?? null, until: seen.until ?? null });
  return { record, due: pushDue(record, now) };
}

function pushDue(record, now) {
  const { state, alerted } = record;
  if (state === 'unknown') {
    return !alerted && now - record.silentSince >= SILENT_AFTER_MS ? 'silent' : null;
  }
  if (state === 'locked') return alerted && record.good >= RESULTS_IN_A_ROW ? 'locked-again' : null;
  if (!BAD.has(state) || record.bad < RESULTS_IN_A_ROW) return null;
  if (record.releasedSince && now - record.releasedSince < REQUESTED_RELEASE_GRACE_MS) return null;
  // Being told a kiosk is silent is not being told that it is unlocked.
  if (!alerted || alerted === 'silent') return 'alert';
  return now - record.pushedAt >= REMIND_EVERY_MS ? 'reminder' : null;
}

/** The record once a push has reached someone. */
export function lockPushSent(record, due, now) {
  if (due === 'locked-again') return { ...record, alerted: null, pushedAt: null };
  return { ...record, alerted: due === 'silent' ? 'silent' : 'bad', pushedAt: now };
}

/** The words of a push. One tag per kiosk, so a later state replaces the earlier card. */
export function lockPush({ deviceId, name }, due, record) {
  const again = due === 'locked-again';
  return { ...lockPushText(name, due, record),
    data: pushData({ tag: `kiosk-lock-${deviceId}`, channel: 'Household alerts', ...(again ? { alertOnce: true } : { importance: 'high' }) }) };
}

function lockPushText(name, due, record) {
  if (due === 'locked-again') return { title: `${name} is locked again`, message: `${name} is fully locked again.` };
  if (due === 'silent') return { title: `${name} is not answering`, message: `${name} hasn't answered for a day, so nobody can tell whether it is locked.` };
  if (record.state === 'cannot-watch') {
    return { title: `${name} can't be watched`, message: `Nobody can tell whether ${name} is locked. ${record.text}` };
  }
  return { title: due === 'reminder' ? `${name} still isn't fully locked` : `${name} isn't fully locked`,
    message: `${name} ${due === 'reminder' ? 'still ' : ''}isn't fully locked. ${record.text}` };
}
