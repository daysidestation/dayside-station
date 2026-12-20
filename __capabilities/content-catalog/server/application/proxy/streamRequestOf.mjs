/**
 * The neutral stream request (spec S1): "this item, at this quality, with this stream
 * session". Validates and normalizes what an HTTP route or a player sends; a bad value is
 * the caller's error (ValidationError -> 400). Provider words stay in the source adapters.
 */
import { ValidationError } from '#domains/core/errors/index.mjs';
import { AUTO_QUALITY, normalizePlaybackQuality, qualityIdOf } from '#shared/contracts/media/playbackQuality.mjs';

const CONTENT_ID = /^[a-z][a-z0-9-]*:[^\u0000-\u001f]+$/;
const STREAM_SESSION_ID = /^[A-Za-z0-9-]{8,64}$/;
const RATE_MIN = 0.5;
const RATE_MAX = 3;
const CAP_KEYS = ['maxResolution', 'maxVideoResolution', 'maxVideoBitrate', 'transcode', 'adaptive'];

const present = (value) => value !== undefined && value !== null && value !== '';

function reject(field, message, value) {
  throw new ValidationError(message, { field, value });
}

function contentIdOf(value) {
  if (typeof value !== 'string' || !CONTENT_ID.test(value)) reject('contentId', 'contentId must be source:id', value);
  return value;
}

function capsOf(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) reject('caps', 'caps must be an object', value);
  const own = Object.fromEntries(CAP_KEYS.filter((key) => Object.hasOwn(value, key)).map((key) => [key, value[key]]));
  try {
    return normalizePlaybackQuality(own);
  } catch (error) {
    return reject('caps', error.message, value);
  }
}

/**
 * @param {object} raw
 * @returns {{ contentId: string, quality: string, playbackRate?: number, startSec?: number,
 *   streamSessionId?: string, session?: string, transport?: 'hls'|'dash',
 *   caps?: object, tracks?: object }}
 */
export function streamRequestOf(raw = {}) {
  const request = { contentId: contentIdOf(raw.contentId), quality: AUTO_QUALITY };
  if (present(raw.quality)) {
    const quality = qualityIdOf(raw.quality);
    if (!quality) reject('quality', 'quality must be auto, audio or a ladder resolution', raw.quality);
    request.quality = quality;
  }
  if (present(raw.playbackRate)) {
    const rate = Number(raw.playbackRate);
    if (!Number.isFinite(rate) || rate < RATE_MIN || rate > RATE_MAX) reject('playbackRate', 'playbackRate must be between 0.5 and 3', raw.playbackRate);
    request.playbackRate = rate;
  }
  if (present(raw.startSec)) {
    const start = Number(raw.startSec);
    if (!Number.isFinite(start) || start < 0) reject('startSec', 'startSec must be a number of seconds, 0 or more', raw.startSec);
    request.startSec = Math.floor(start);
  }
  if (present(raw.streamSessionId)) {
    if (typeof raw.streamSessionId !== 'string' || !STREAM_SESSION_ID.test(raw.streamSessionId)) {
      reject('streamSessionId', 'streamSessionId must be 8 to 64 of A-Z a-z 0-9 -', raw.streamSessionId);
    }
    request.streamSessionId = raw.streamSessionId;
  }
  if (present(raw.session)) {
    if (typeof raw.session !== 'string') reject('session', 'session must be a string', raw.session);
    request.session = raw.session;
  }
  if (present(raw.transport)) {
    if (raw.transport !== 'hls' && raw.transport !== 'dash') {
      reject('transport', 'transport must be hls or dash', raw.transport);
    }
    request.transport = raw.transport;
  }
  if (present(raw.caps)) {
    const caps = capsOf(raw.caps);
    if (Object.keys(caps).length) request.caps = caps;
  }
  if (raw.tracks && typeof raw.tracks === 'object' && !Array.isArray(raw.tracks)) request.tracks = raw.tracks;
  return request;
}

/**
 * A release of a stream session (spec S4): its id, and the item it streamed when known
 * (so its source can end it). A bad value is the caller's error.
 * @returns {{ streamSessionId: string, contentId?: string }}
 */
export function releaseRequestOf(raw = {}) {
  if (typeof raw.streamSessionId !== 'string' || !STREAM_SESSION_ID.test(raw.streamSessionId)) {
    reject('streamSessionId', 'streamSessionId must be 8 to 64 of A-Z a-z 0-9 -', raw.streamSessionId);
  }
  const request = { streamSessionId: raw.streamSessionId };
  if (present(raw.contentId)) request.contentId = contentIdOf(raw.contentId);
  return request;
}

export default streamRequestOf;
