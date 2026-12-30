// frontend/src/modules/Media/cast/castCopy.js
// Human-facing copy for the cast flow. Internal step names, device states,
// and raw ids stop here — everything this module returns is meant to be
// read by a person on a couch, not a developer in a log.

import { isHubSpeaker } from "./speakerStart.js";
import { isReadFormat } from "../../../../../shared/contracts/media/reading.mjs";
import { cannotUse, refusalOf } from '../shared/refusal.js';
import { speakerRefusalText } from "../../../../../shared/contracts/media/hubSpeaker.mjs";

export { speakerRefusalText };

// Wake-and-load steps (WakeAndLoadService.mjs STEPS) → what the user sees.
// Order: power → verify → volume → prepare → prewarm → load (→ playback).
// Wording fits the kind of screen (RELY.2a/AC3): a speaker is never a "TV".
const STEP_LABELS = {
  tv: {
    power: 'Turning on TV…',
    verify: 'Checking the TV…',
  },
  speaker: {
    power: 'Waking the speaker…',
    verify: 'Checking the speaker…',
  },
  screen: {
    power: 'Waking the screen…',
    verify: 'Checking the screen…',
  },
  phone: {
    power: 'Reaching the phone…',
    verify: 'Checking the phone…',
  },
};
const COMMON_STEPS = {
  volume: 'Setting volume…',
  prepare: 'Getting ready…',
  prewarm: 'Loading…',
  load: 'Starting playback…',
  playback: 'Starting playback…',
};

const SPEAKER_TYPES = new Set(['speaker', 'speaker-lane']);
const TV_TYPES = new Set(['shield-tv']);

/**
 * The kind of screen a device is, for wording only: 'tv' | 'speaker' | 'phone' | 'screen'.
 * Unknown devices are a generic screen — never assumed to be a TV.
 */
export function deviceKind(device) {
  const type = typeof device?.type === 'string' ? device.type : '';
  // The household phone app: plays sound on the phone (content_control phone-inbox).
  if (type === 'phone' || device?.content_control?.provider === 'phone-inbox') return 'phone';
  const icon = typeof device?.icon === 'string' ? device.icon.trim() : '';
  if (SPEAKER_TYPES.has(type) || icon === 'speaker' || icon === '🔊') return 'speaker';
  if (TV_TYPES.has(type) || /tv$/i.test(type) || icon === 'tv' || icon === '📺') return 'tv';
  return 'screen';
}

/** Friendly in-progress label for a wake step on a kind of screen. */
export function friendlyStepLabel(step, kind = 'tv') {
  return STEP_LABELS[kind]?.[step] ?? STEP_LABELS.screen[step] ?? COMMON_STEPS[step] ?? 'Working…';
}

/**
 * The step a start is at, for wording. A game that takes its time brings its own words ("Still starting"); a speaker's
 * are the link's, which speakerStart.js reads.
 */
export function startStepLabel({ step, detail = null }, kind = 'tv') {
  return detail && step === 'playback' && kind !== 'speaker' ? `${detail}…` : friendlyStepLabel(step, kind);
}

/** "Turning on TV" (no ellipsis) — for failure sentences. */
export function friendlyStepPhrase(step, kind = 'tv') {
  const label = STEP_LABELS[kind]?.[step] ?? STEP_LABELS.screen[step] ?? COMMON_STEPS[step];
  return label ? label.replace(/…$/, '') : null;
}

/** What the screen is called in a sentence: "the TV", "the speaker", "the screen". */
export function deviceKindNoun(kind) {
  return kind === 'tv' ? 'TV' : kind === 'speaker' ? 'speaker' : kind === 'phone' ? 'phone' : 'screen';
}

/** Pages or a photo: it stands there, and nothing about it plays. */
const isLookedAt = (item) => item?.format === 'image' || isReadFormat(item?.format);
const BUSY_STATES = new Set(['playing', 'paused', 'buffering', 'stalled']);

/**
 * The picker row's status: what Devices says of it (fleet/fleetStatus.js), with the title when something is on.
 * @param {object|null} entry its live report
 * @param {{ doing: string, is: string, now: object|null }} status `statusIn`'s answer
 * @returns {{text: string, tone: 'active'|'idle'|'off'}}
 */
export function pickerStatus(entry, status) {
  if (status.is === 'off') return { text: status.doing, tone: 'off' };
  const snap = entry?.snapshot;
  const title = snap?.currentItem?.title ?? null;
  if (title && BUSY_STATES.has(snap.state) && status.now?.sure) {
    // Pages and photos stand there: nothing about them is paused or plays.
    const word = isLookedAt(snap.currentItem) ? 'Showing' : snap.state === 'paused' ? 'Paused' : 'Playing';
    return { text: `${word}: ${title}`, tone: 'active' };
  }
  return { text: status.doing, tone: 'idle' };
}

/** Said once under a list of devices when one of them does not report: it is dimmed and still takes a play. */
export const STILL_PLAYS = 'You can still play on a device that is not reporting.';
export const stillPlays = (status) => status.is === 'unsure' && !status.needsApp;

const PICKER_WAKE_STEPS = new Set(['power', 'verify']);

/**
 * Addendum item 2 (2026-11-26): a Play on… row's whole state: Off, Waking
 * up… / Starting… with a busy spinner while a start is in flight there,
 * ✓ Playing this, or the plain status. A row that a tap could not improve is
 * disabled and says why in its own status line.
 * @param {{ entry: Object|null, status: Object, starting: Object|null, sourceContentId: string|null }} p
 *   `status`: what is known of the device (`statusIn`, fleet/fleetStatus.js).
 *   `starting` is the in-flight outcome record for this screen, if any.
 * @returns {{ text: string, tone: 'active'|'idle'|'off'|'busy', busy: boolean, playingThis: boolean, disabled: boolean }}
 */
export function pickerRowState({ entry = null, status, starting = null, sourceContentId = null } = {}) {
  const plain = pickerStatus(entry, status);
  if (starting) {
    const last = starting.steps?.[starting.steps.length - 1]?.step ?? null;
    const waking = PICKER_WAKE_STEPS.has(last) || (!last && plain.tone === 'off');
    const title = starting.item?.title ?? starting.title ?? null;
    return {
      text: waking ? 'Waking up…' : (title ? `Starting ${title}…` : 'Starting…'),
      tone: 'busy', busy: true, playingThis: false, disabled: true,
    };
  }
  // A phone whose app is closed says so (fleet/deviceStatus.js); a play there would sit unheard, so the tap is not offered.
  if (status.needsApp) return { ...plain, tone: 'off', busy: false, playingThis: false, disabled: true };
  const snap = entry?.offline ? null : entry?.snapshot;
  const current = status.now?.sure ? snap?.currentItem?.contentId ?? null : null;
  if (sourceContentId && current === sourceContentId && BUSY_STATES.has(snap.state)) {
    return {
      text: snap.state === 'paused' ? 'Paused on this' : 'Playing this',
      tone: 'active', busy: false, playingThis: true, disabled: true,
    };
  }
  return { ...plain, busy: false, playingThis: false, disabled: false };
}

/**
 * Is this device mid-something a cast would steamroll?
 * Only answers when a snapshot exists — no snapshot means "unknown",
 * and unknown must not warn (returns null).
 * @returns {{phrase: string}|null} e.g. { phrase: 'playing Bluey' }
 */
export function describeBusy(entry) {
  const snap = entry?.snapshot;
  if (!snap || entry.offline) return null;
  const title = snap.currentItem?.title ?? null;
  if (!title || !BUSY_STATES.has(snap.state)) return null;
  if (isLookedAt(snap.currentItem)) return { phrase: `showing ${title}` };
  return { phrase: snap.state === 'paused' ? `paused on ${title}` : `playing ${title}` };
}

/**
 * RELY.5a: a held video is waiting for its FILE only when the hold came from a
 * refused source (`source-unavailable`, or its gave-up at the wait cap). A hold
 * after the stall ladder or an unplayable stream ("media-error-unplayable",
 * "early-eof", …) is on a file the backend called readable: nobody is
 * repairing anything, so it must not say so.
 */
export function heldForFileRepair(reason) {
  return !reason || /^source-unavailable/.test(String(reason));
}

/** Why a press never reached the screen: "The TV did not turn on". */
export function notSentReason(d, kind) {
  const noun = deviceKindNoun(kind);
  if (d?.failedStep === 'power' || d?.failedStep === 'verify') return `The ${noun} did not turn on`;
  if (d?.failedStep === 'input') return `The ${noun}'s remote input is not ready`;
  return `The ${noun} isn't connected`;
}

/**
 * Addendum item 3: the reason a start on a screen failed, in words, or null.
 * not-sent → what kept it from reaching the screen; failed → the step it
 * stopped at; unconfirmed → the screen never reported it playing.
 */
/**
 * Why a play to a playback-hub speaker was refused, in words: the backend's
 * (the hub's own message, or the plain text for its code), and never a bare
 * reason code. Null for anything that is not a hub speaker.
 */
export function speakerRefusal(d) {
  if (!isHubSpeaker(d?.targetId ?? d?.deviceId)) return null;
  const error = typeof d?.error === 'string' && d.error && d.error !== 'unknown' ? d.error : null;
  if (error && !speakerRefusalText(error)) return wordsOfReason(error);
  return speakerRefusalText(error ?? d?.refusal) ?? speakerRefusalText(d?.refusal) ?? null;
}

const OFF = 'It is off or out of reach.';
const NOTHING_ON = 'Nothing is playing there now.';
const CHANGED = 'Something else started there first.';
const NOT_THERE = 'It cannot do that.';
const NOT_READY = 'It was not ready. Try again.';
const NO_ANSWER = 'It did not answer.';
const SOMETHING_WRONG = 'Something went wrong. Try again.';

// How a program says that nobody answered it.
const UNANSWERED = /\b(?:ECONN\w+|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|timeout|timed out|socket hang up)\b/i;
// What only a program says: an address, a path, a file with its line, a stack, a constant, data.
const PROGRAM = new RegExp([
  '://', '\\b\\d{1,3}(?:\\.\\d{1,3}){3}\\b', '\\b[\\w-]+\\.[\\w.-]+:\\d+', '\\b[\\w-]+\\.(?:local|lan|home|internal)\\b', '(?:^|\\s)/[\\w.-]+/',
  '\\n', '\\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\\b', '\\b\\w+Error\\b', '\\b(?:undefined|null|NaN)\\b', '[{}\\[\\]<>]', 'is not a function',
].join('|'));

// The codes the server, a screen or this device answers with, in words. "It" is the device the line above names.
const REASON_TEXT = Object.freeze({
  EMPTY_COLLECTION: 'There is nothing in it to play.',
  CONTENT_NOT_FOUND: 'It is not in the library any more.',
  CONTENT_RESOLVE_FAILED: 'It could not be opened. It may not be in the library any more.',
  ITEM_NOT_FOUND: 'It is not there any more.',
  NOT_FOUND: 'It is not there any more.',
  QUEUE_ITEM_NOT_FOUND: 'It is not in the queue any more.',
  EPHEMERAL: 'A shared video is not kept.',
  SEARCH_TEXT_TOO_SHORT: 'Type more letters to search.',
  DEVICE_NOT_FOUND: 'That device is not set up any more.',
  DEVICE_OFFLINE: OFF,
  DEVICE_LOST: OFF,
  WAKE_FAILED: 'It did not turn on.',
  NO_RECEIVER: 'Its page is not open, so nothing there can answer.',
  DEVICE_REFUSED: 'It would not do that.',
  REFUSED: 'It would not do that.',
  DEVICE_BUSY: 'It is busy with something else. Try again.',
  SCREEN_BUSY: 'It is showing something else.',
  CHOOSE_PHONE: 'Two phones answer to that name. Choose one.',
  IDEMPOTENCY_CONFLICT: 'It was already asked for something else. Try again.',
  ADD_ONLY: 'It only takes additions to its queue now.',
  QUEUE_FULL: 'The queue is full.',
  NO_PLAYBACK: NOTHING_ON,
  PLAYBACK_OWNER_UNAVAILABLE: NOTHING_ON,
  PLAYBACK_CHANGED: CHANGED,
  SOURCE_CHANGED: CHANGED,
  ITEM_ACTION_CANCELLED: 'Something newer was asked for.',
  PLAYER_NOT_READY: NOT_READY,
  NOT_READY,
  PUT_BACK_UNAVAILABLE: 'There is nothing to put back.',
  NOTHING_SIMILAR: 'Nothing similar was found.',
  NO_COUNTDOWN: 'The countdown is over.',
  SLEEP_RESUME_UNAVAILABLE: 'There is nothing to go back to.',
  NOT_APPLIED: 'It did not take it.',
  ITEM_ACTION_UNSUPPORTED: NOT_THERE,
  HANDOFF_UNSUPPORTED: NOT_THERE,
  CONTROL_UNAVAILABLE: NOT_THERE,
  QUALITY_UNSUPPORTED: NOT_THERE,
  UNSUPPORTED: NOT_THERE,
  SCREEN_PREVIEW: 'This is a preview, so nothing was sent.',
  STORE_UNAVAILABLE: 'The server could not save it. Try again.',
});

/**
 * What kept a device from it, for a person: words as they came; for a code (its own, or the one in a refused
 * request) the words above, and one plain sentence for a code without any. A program's own words (an address, a stack,
 * a constant) never reach the page: what they come to is said instead.
 */
export function wordsOfReason(reason) {
  if (typeof reason !== 'string' || !reason) return null;
  if (/^network[ -]error\b/i.test(reason)) return 'Could not reach the server.';
  if (/^ack-timeout\b/.test(reason)) return NO_ANSWER;
  const status = /^HTTP (\d{3})\b/.exec(reason)?.[1];
  const code = status ? /"code" *: *"([A-Z][A-Z0-9_]+)"/.exec(reason)?.[1] : reason;
  if (REASON_TEXT[code]) return REASON_TEXT[code];
  const refusal = code === 'UNAUTHORIZED' ? 'signed-out' : refusalOf({ status });
  if (refusal) return `${cannotUse(refusal, 'this device')}.`;
  if (status) return Number(status) >= 500 ? 'The server could not do it. Try again.' : SOMETHING_WRONG;
  if (UNANSWERED.test(reason)) return NO_ANSWER;
  if (PROGRAM.test(reason)) return SOMETHING_WRONG;
  const isCode = !/\s/.test(reason) && (/[_:-]/.test(reason) || reason === 'unknown' || /^[A-Z]{2,}$/.test(reason));
  return isCode ? speakerRefusalText(reason) ?? SOMETHING_WRONG : reason;
}

export function failureReason(d, phase, kind) {
  if (d?.said) return d.said;
  if (phase === 'failed' || phase === 'not-sent') {
    const refusal = speakerRefusal(d);
    if (refusal) return refusal;
  }
  if (phase === 'not-sent') return notSentReason(d, kind);
  if (phase === 'unconfirmed') return 'it never reported playing';
  const phrase = friendlyStepPhrase(d?.failedStep, kind);
  if (phrase) return `Stopped while ${phrase.charAt(0).toLowerCase()}${phrase.slice(1)}`;
  return d?.error === 'unknown' ? null : wordsOfReason(d?.error);
}

export default { pickerRowState, notSentReason, failureReason, friendlyStepLabel, friendlyStepPhrase, deviceKind, deviceKindNoun, pickerStatus, describeBusy };
