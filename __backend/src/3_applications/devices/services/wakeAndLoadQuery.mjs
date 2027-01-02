/**
 * Pure readings of a load query: what it asks for, with no device or clock.
 *
 * @module applications/devices/services
 */
import { decodeItemAction } from '#shared-contracts/media/item-action.mjs';
import { isGameId } from '#shared-contracts/media/itemFormat.mjs';
import { isEndOfQueueMode } from '#shared-contracts/media/sessionControls.mjs';
import { SHARE_PARAMS } from '#shared-contracts/media/shareRef.mjs';

/** A screen that is a page or an app announcing itself (`browser:<token>`): it is on, or it is not there. */
export const isBrowserScreen = (deviceId) => typeof deviceId === 'string' && deviceId.startsWith('browser:');
export const isDisplayQuery = (query) => typeof query?.display === 'string' && query.display.length > 0;

/**
 * What a load is FOR, for folding repeats: the title, and the share it carries (shareJob / sharePlaylist). The same
 * id played from a menu and from a share are different intents: folding them would drop the share, or make a menu
 * play a share. Two displays are the same only at the same place: another page or article is a new load, and so is a game
 * from another person, for another player or from the beginning: each of them is asked about on its own.
 */
export function loadIntent(query, options = {}) {
  // The same title for another screen of the device is another load.
  if (options.screen != null) {
    return `screen=${options.screen}|${loadIntent(query, { ...options, screen: null }) ?? JSON.stringify(query ?? {})}`;
  }
  if (query?.play == null) {
    if (!isDisplayQuery(query)) return null;
    const game = isGameId(query.display) ? gameAsk(query, options) : {};
    return ['display', query.display, query.page, query.range, query.stay, query.silent, ...Object.values(game)].map((part) => part ?? '').join('|');
  }
  const share = SHARE_PARAMS.map((key) => (query[key] != null ? `${key}=${query[key]}` : '')).join('|');
  return `${String(query.play)}|${share}`;
}

/**
 * Who asks for a game, and whose. Without a player it is the sender's own. `who` is the member who sends it or is signed
 * in there; with nobody known, `atHome` still decides whom they may name.
 */
export function gameAsk({ player, start }, { senderId = null, asker = null } = {}) {
  const who = senderId ?? asker?.account ?? null;
  return { who, atHome: !who && asker?.atHome === true, player: player === 'nobody' ? null : player ?? senderId, start: start ?? 'resume' };
}

/** brief=1|<seconds>|true asks to show OVER the programme; brief=0 does not. */
export function isBriefQuery(query) {
  const v = query?.brief;
  if (v === undefined || v === null || v === '' || v === false) return false;
  return !['0', 'false', 'no', 'off'].includes(String(v).toLowerCase());
}

/**
 * paused=1|true: a hand-off from a paused phone. The screen holds the item
 * paused where the phone was, so it never plays by itself: like a paused
 * adopt, the outcome watchdog is not armed for it.
 */
export function isPausedQuery(query) {
  const v = query?.paused;
  if (v === undefined || v === null || v === '' || v === false) return false;
  return !['0', 'false', 'no', 'off'].includes(String(v).toLowerCase());
}

/** Whether the query starts something now, rather than adding to what plays. */
function isPlayNow(query) {
  if (query.itemAction == null) return (query.op ?? 'play-now') === 'play-now';
  try { return ['playNow', 'shuffle'].includes(decodeItemAction(query.itemAction)?.kind); } catch { return false; }
}

/** What a query says about how, not what. */
const MANNER = new Set(['volume', 'quality', 'maxVideoResolution', 'op', 'shuffle']);

/** Whether a send puts something else in the place of what a screen shows: not an add, a play-next, a brief look or a mere wake. */
export function replacesWhatPlays(query = {}, { adoptSnapshot = null } = {}) {
  if (adoptSnapshot) return true;
  if (isBriefQuery(query) || query['play-next'] != null || !isPlayNow(query)) return false;
  return Object.keys(query).some((key) => !MANNER.has(key));
}

/**
 * What the screen does when this load's programme plays through — the
 * `endOfQueue` the screen's session controls apply from the queue op
 * (screenSessionControls.applyCastEnd), or null to leave the screen's own.
 *
 * - An explicit `endOfQueue` (stop|repeat|similar|off) always wins: the hook
 *   for any other end behaviour a caller wants.
 * - Otherwise a CAST — a person's device starting a programme on a screen that
 *   can power off — ends with the screen off. Automations (HA, schedules, NFC,
 *   which carry their own `end:`), an Add, a play-next and a Show-briefly
 *   change nothing.
 *
 * @returns {{ mode: string|null, reason: string }}
 */
export function resolveCastEndOfQueue(query = {}, { origin = null, canPowerOff = false, endBehavior = null } = {}) {
  const explicit = query?.endOfQueue;
  if (explicit !== undefined && explicit !== null && explicit !== '') {
    return isEndOfQueueMode(explicit) ? { mode: explicit, reason: 'explicit' } : { mode: null, reason: 'invalid' };
  }
  if (origin?.kind !== 'device') return { mode: null, reason: 'not-a-cast' };
  if (endBehavior && endBehavior !== 'nothing') return { mode: null, reason: 'end-behavior' };
  if (isBriefQuery(query)) return { mode: null, reason: 'brief' };
  if (!isPlayNow(query)) return { mode: null, reason: 'not-a-replace' };
  if (!canPowerOff) return { mode: null, reason: 'no-power-control' };
  return { mode: 'off', reason: 'cast-default' };
}

/** The queue params of an item action, with the load's end mode riding along. */
export function itemActionParams(contentQuery) {
  const action = decodeItemAction(contentQuery.itemAction);
  if (!action) return null;
  return contentQuery.endOfQueue ? { ...action, endOfQueue: contentQuery.endOfQueue } : action;
}
