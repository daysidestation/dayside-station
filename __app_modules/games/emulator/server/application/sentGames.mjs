import { meterDeviceId, playedGameId } from '#shared/contracts/media/itemFormat.mjs';
import { GAME_CLOSE_REASONS } from '#shared/contracts/media/gameCloseReasons.mjs';
import { PLAY_WINDOW_MS } from './EmulatorAccessPolicy.mjs';

/**
 * Games sent to screens. Each send leaves a grant: this screen may read and
 * write this player's saves for this game, because the server said so. A grant
 * ends two hours after the send or the last save accepted under it, and twelve
 * hours after the send however often the game saves.
 *
 * A screen can hold several. The game that was running when another one was sent
 * still has its last save to write, so a send never takes an earlier grant away.
 *
 * Closing the game ends its send: nothing opens or pays under it again. Only a save that names it is still taken,
 * for as long as the grant would have lasted.
 *
 * @typedef {object} SentGame
 * @property {string} sendId
 * @property {string} screenId       the id of the page that shows the game: a devices.yml id (`office-tv`) or a
 *                                   browser's own id (`browser:<token>`). A device can have more than one page, such
 *                                   as a TV and a monitor, so the id the sender addressed can differ from it.
 * @property {string} system
 * @property {string} gameId         the web library's id for the game
 * @property {string} catalogId
 * @property {string|null} player    the player's member id (`Membership.personId`), or null for nobody: then no
 *                                   saves are opened. Save folders carry the same id in lower case.
 * @property {string|null} startedBy the sender's member id, or null when nobody is known to have sent it
 * @property {'resume'|'new'} start  `new` until the player's progress was reset for this send
 * @property {number} sentAt         the send, ms
 * @property {number} at             the send or the last accepted save, ms
 * @property {number|null} seenAt    when its screen last showed the game, ms, or null while it has not
 * @property {{ at: number, why: string }|null} closed  when the game was closed and why (gameCloseReasons.mjs)
 */

/** A game left running saves by itself, so saves alone must not keep a grant open. */
const LONGEST_MS = 12 * 60 * 60 * 1000;
/** A time further ahead than this means the clock was set back: the grant's age is unknown, so it has ended. */
const CLOCK_SKEW_MS = 60_000;
/** A game saves every 15 seconds; the store hears of it once a minute. */
const PERSIST_EVERY_MS = 60_000;

/** A screen says every ten seconds which game it shows, paused or not (arcadeGameSessionReporter.js). */
const SHOWN_MS = 60_000;

const norm = (id) => String(id ?? '').trim().toLowerCase();
const isText = (value) => typeof value === 'string' && value !== '';
const isPerson = (value) => value === null || isText(value);
const isClose = (value) => value == null || (Number.isFinite(value.at) && GAME_CLOSE_REASONS.includes(value.why));

/**
 * @param {object} deps
 * @param {() => number} [deps.now]
 * @param {{ read: () => SentGame[], write: (grants: SentGame[]) => void }} [deps.store]
 * @param {object} [deps.logger]
 * @param {number} [deps.windowMs]
 */
export function createSentGames({ now = () => Date.now(), store = null, logger = null, windowMs = PLAY_WINDOW_MS } = {}) {
  const grants = new Map(); // sendId -> SentGame, in the order of sending
  const writtenAt = new Map(); // sendId -> when a save under it last reached the store
  function isLive({ sentAt, at }) {
    const current = now();
    return current <= at + windowMs && current <= sentAt + LONGEST_MS && Math.max(at, sentAt) <= current + CLOCK_SKEW_MS;
  }
  const isGrant = (row) => [row?.sendId, row?.screenId, row?.system, row?.gameId].every(isText)
    && isPerson(row.player) && isPerson(row.startedBy) && ['resume', 'new'].includes(row.start)
    && Number.isFinite(row.sentAt) && Number.isFinite(row.at) && isClose(row.closed)
    && (row.seenAt == null || Number.isFinite(row.seenAt));

  try {
    const rows = store?.read() ?? [];
    if (!Array.isArray(rows)) throw new Error('not a list');
    const good = rows.filter(isGrant);
    for (const row of good) grants.set(row.sendId, Object.freeze({ ...row, seenAt: row.seenAt ?? null, closed: row.closed ?? null }));
    if (good.length < rows.length) logger?.warn?.('emulator.sent_games.rows_damaged', { dropped: rows.length - good.length });
  } catch (error) {
    logger?.warn?.('emulator.sent_games.unreadable', { error: error.message });
  }

  function persist() {
    for (const [sendId, grant] of grants) {
      if (isLive(grant)) continue;
      grants.delete(sendId);
      writtenAt.delete(sendId);
    }
    try { store?.write([...grants.values()]); } catch (error) {
      logger?.warn?.('emulator.sent_games.write_failed', { error: error.message });
    }
  }
  const latest = (matches) => [...grants.values()].findLast((grant) => isLive(grant) && matches(grant)) ?? null;

  const isShown = (grant, { deviceId, contentId }) => meterDeviceId(grant.screenId) === meterDeviceId(deviceId)
    && playedGameId({ catalogId: grant.catalogId, system: grant.system, id: grant.gameId }) === contentId;
  const latestOpen = (matches) => latest((grant) => !grant.closed && matches(grant));

  return {
    /** Remember a send. @param {Omit<SentGame, 'sentAt'|'at'|'closed'>} grant */
    record({ sendId, screenId, system, gameId, catalogId, player, startedBy, start }) {
      // Saves under this grant name the sender, or say with null that nobody knows. A caller that forgets is a fault.
      if (!isPerson(startedBy)) {
        throw Object.assign(new Error('A sent game must say who sent it, or that nobody is known'), { code: 'ESENDERREQUIRED' });
      }
      // The same send asked for again must not reset progress a second time.
      const before = grants.get(sendId);
      const again = before?.start === 'resume';
      const sentAt = now();
      grants.delete(sendId);
      grants.set(sendId, Object.freeze({
        sendId, screenId, system, gameId, catalogId, player, startedBy, start: again ? 'resume' : start, sentAt, at: sentAt,
        seenAt: before?.seenAt ?? null, closed: before?.closed ?? null,
      }));
      persist();
    },
    /** Take a send back, for one that failed. */
    revoke(sendId) {
      writtenAt.delete(sendId);
      if (grants.delete(sendId)) persist();
    },
    /** A save was accepted under this grant: it stays open for another window, up to its longest. */
    used({ sendId }) {
      const grant = grants.get(sendId);
      if (!grant) return;
      const at = now();
      grants.set(sendId, Object.freeze({ ...grant, at }));
      if (at - (writtenAt.get(sendId) ?? -Infinity) < PERSIST_EVERY_MS) return;
      writtenAt.set(sendId, at);
      persist();
    },
    /** The player's progress was reset for this send: a reload of the screen resumes the game. */
    started(sendId) {
      const grant = grants.get(sendId);
      if (grant?.start !== 'new') return;
      grants.set(sendId, Object.freeze({ ...grant, start: 'resume' }));
      persist();
    },
    /**
     * The game was closed on its screen. The first report counts.
     * @param {{ sendId: string, deviceId: string, why: string }} closed  `deviceId` is the id the page meters with
     * @returns {boolean} whether that send to that screen is on record
     */
    close({ sendId, deviceId, why }) {
      if (!GAME_CLOSE_REASONS.includes(why)) throw Object.assign(new Error('A game is closed for a known reason'), { code: 'ECLOSEREASON' });
      const grant = grants.get(sendId);
      if (!grant || meterDeviceId(grant.screenId) !== meterDeviceId(deviceId)) return false;
      if (!grant.closed) {
        grants.set(sendId, Object.freeze({ ...grant, closed: Object.freeze({ at: now(), why }) }));
        persist();
      }
      return true;
    },
    /**
     * A screen says which game it shows. A sent game that was there, with another one in its place, is over: the page
     * that showed it is gone, and its own report of that may never have arrived. A send whose game has not been there
     * yet waits for its page.
     * @param {{ deviceId: string, contentId: string, at: number }} shown
     */
    seen({ deviceId, contentId, at }) {
      let changed = false;
      for (const grant of [...grants.values()]) {
        if (grant.closed || meterDeviceId(grant.screenId) !== meterDeviceId(deviceId) || !(at > (grant.seenAt ?? -Infinity))) continue;
        if (isShown(grant, { deviceId, contentId })) {
          changed ||= grant.seenAt === null;
          grants.set(grant.sendId, Object.freeze({ ...grant, seenAt: at }));
        } else if (grant.seenAt !== null) {
          changed = true;
          grants.set(grant.sendId, Object.freeze({ ...grant, closed: Object.freeze({ at: now(), why: 'screen' }) }));
        }
      }
      if (changed) persist();
    },
    /** What is on record of one send, also once it is closed. @returns {SentGame|null} */
    read: (sendId) => grants.get(sendId) ?? null,
    /** The latest game sent to a screen that was not closed, whichever was saved last. @returns {SentGame|null} */
    newest: (screenId) => latestOpen((grant) => norm(grant.screenId) === norm(screenId)),
    /** The screen that has this player's game open now, by its own reports, or null. @returns {string|null} */
    openOn: ({ system, gameId, player }) => (norm(player) ? latestOpen((grant) => grant.system === system && grant.gameId === gameId
      && norm(grant.player) === norm(player) && grant.seenAt !== null && now() - grant.seenAt <= SHOWN_MS)?.screenId ?? null : null),
    /**
     * The grant that opens this player's saves for this game on this screen: the send that is named, or else the latest
     * that was not closed. The last save of a closed game names its send.
     * @returns {SentGame|null}
     */
    find: ({ screenId, system, gameId, player, sendId = null }) => (norm(player) ? (sendId ? latest : latestOpen)((grant) => norm(grant.screenId) === norm(screenId)
      && grant.system === system && grant.gameId === gameId && norm(grant.player) === norm(player)
      && (!sendId || grant.sendId === sendId)) : null),
    /**
     * Who sent the game a screen reports playing, and for whom.
     * @returns {{startedBy: string|null, player: string|null}|null}  null when nobody sent it there, or it was closed since
     */
    sendFor({ deviceId, contentId }) {
      const grant = latestOpen((sent) => isShown(sent, { deviceId, contentId }));
      return grant && { startedBy: grant.startedBy, player: grant.player };
    },
  };
}
