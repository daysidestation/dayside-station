// A start sent to a playback-hub speaker (`speaker-<colour>`).
//
// The backend sends a speaker's load as the hub's play command and answers
// as soon as the hub takes it (HubSpeakerLoad.mjs): there is no screen to
// report the play, so no `playback` watchdog step follows. A speaker that is
// off can take 12–60 s to page (more after a missed first try), switch its light on and cache, so the Media
// app follows the speaker's own fleet snapshot (HubFleetBridge) instead:
//
//   sent, not yet playing          → "Starting on <name>…"
//   the snapshot plays what was sent → confirmed (the handle shows its session);
//                                     the song from before still playing is not
//   120 s after the send, not playing → "Didn't connect" (never retried here;
//                                     Retry is the person's)
//   playing after that             → confirmed after all
//
// A list of unknown kind is sent as it is. What is in it is read beside that:
// with nothing the hub can play (it takes rows with a `mediaUrl`), the start
// ends at once with that said, instead of waiting out the 120 s.
//
// Spec: ops:docs/superpowers/specs/2026-12-01-cast-to-hub-speaker-design.md §3.
import { outcomePhase } from './dispatchReducer.js';
import { HUB_SPEAKER_ID_PREFIX, hubPlayableContentId, isAnotherPlay } from '../../../../../shared/contracts/media/hubSpeaker.mjs';

export { HUB_SPEAKER_ID_PREFIX };
export const SPEAKER_CONNECT_TIMEOUT_MS = 120_000; // a cold bulb took 44 s on 2026-12-11; the old 60 s left no room for a retry or two
export const SPEAKER_DID_NOT_CONNECT = 'speaker-did-not-connect';
/** The hub took it, and nothing in what was sent is sound it can play. */
export const SPEAKER_NOTHING_TO_PLAY = 'speaker-nothing-to-play';
export const nothingToPlayWords = (title, name) => `Nothing in ${title ?? 'it'} could be played on ${name}`;
export const SPEAKER_REPORTED_PLAYING = 'speaker-reported-playing';

const START_KINDS = new Set(['play', 'shuffle', 'playNow']);

/** A playback-hub speaker: a `speaker-<colour>` id; a known device must be `type: speaker`. */
export function isHubSpeaker(deviceId, device = null) {
  if (typeof deviceId !== 'string' || !deviceId.startsWith(HUB_SPEAKER_ID_PREFIX)) return false;
  if (deviceId.length === HUB_SPEAKER_ID_PREFIX.length) return false;
  return device == null || device.type === 'speaker';
}

function isSpeakerStart(record) {
  if (!record || record.distance !== 'far') return false;
  if (record.operation === 'add' || !START_KINDS.has(record.kind)) return false;
  return isHubSpeaker(record.targetId ?? record.deviceId);
}

function readsPlaying(entry) {
  if (!entry || entry.offline || entry.isStale) return false;
  return entry.snapshot?.state === 'playing';
}

/** Playing, and by this start: what was sent, or a play that began after it. Not what `playedBefore` (hubSpeaker.mjs) goes on with. */
function playsOurs(record, entry) {
  if (!readsPlaying(entry)) return false;
  const { snapshot } = entry;
  if (snapshot.lane?.dispatchId && snapshot.lane.dispatchId !== record.attemptId) return false;
  if (snapshot.lane?.dispatchId && snapshot.lane.dispatchPhase === 'started') return true;
  const before = record.playedBefore ?? null;
  if (!before) return true;
  const id = (contentId) => hubPlayableContentId(contentId) ?? contentId ?? null;
  const current = id(snapshot.currentItem?.contentId);
  if (snapshot.currentItem?.queueItemId && current === id(record.item?.contentId)) return true;
  return isAnotherPlay(before, snapshot);
}

/** When a waiting speaker start reads "Didn't connect" (ms epoch), or null. */
export function speakerStartDueAt(record) {
  if (!isSpeakerStart(record) || (record.phase ?? outcomePhase(record)) !== 'sent') return null;
  // When the record entered `sent`, stored once by the reducer. Never
  // updatedAt: it moves on every step and would push the deadline back.
  const since = Date.parse(record.sentAt ?? '');
  return Number.isFinite(since) ? since + SPEAKER_CONNECT_TIMEOUT_MS : null;
}

/**
 * What a speaker start resolves to now: 'confirmed', 'timeout', or null (no change).
 * @param {Object} record  outcome record
 * @param {Object|null} entry  the speaker's fleet entry
 * @param {number} nowMs
 */
export function speakerStartResolution(record, entry, nowMs) {
  if (!isSpeakerStart(record)) return null;
  const phase = record.phase ?? outcomePhase(record);
  if (phase === 'sent') {
    if (playsOurs(record, entry)) return 'confirmed';
    const due = speakerStartDueAt(record);
    return due !== null && nowMs >= due ? 'timeout' : null;
  }
  if (phase === 'unconfirmed' && record.reason === SPEAKER_DID_NOT_CONNECT && playsOurs(record, entry)) return 'confirmed';
  return null;
}

/**
 * What the hub says it is doing while a speaker is not yet playing, in a few
 * words for the "Starting on <name>…" line: the try it is on, and when the next
 * comes. Null when there is nothing worth adding. The words come from the hub's
 * own link status (`snapshot.link`), never guessed here.
 */
export function speakerLinkStep(snapshot) {
  const link = snapshot?.link;
  if (!link) return null;
  if (link.code === 'idle') return 'connected, starting the music';
  if (link.code !== 'absent') return null;
  const failed = /(\d+) tr(?:y|ies) failed/.exec(link.detail ?? '');
  if (!failed) return 'connecting…';
  const next = /next in (\d+) s/.exec(link.detail ?? '');
  return `connecting, try ${Number(failed[1]) + 1}${next ? ` (next in ${next[1]} s)` : ''}`;
}

/**
 * What to say of a speaker that is off or out of range, and what happens next. Null for one that is connected.
 * The hub's detail begins with "reconnecting" only while it means to play there: the song it was on, or what is planned.
 * @returns {{ status: string, help: string|null }|null}
 */
export function speakerAway(snapshot, name) {
  const link = snapshot?.link;
  if (link?.code !== 'absent') return null;
  const goesOn = /^reconnecting/.test(link.detail ?? '');
  return { status: 'Not connected', help: goesOn ? `Turn ${name} on, or bring it closer. Its music then plays by itself.` : null };
}
