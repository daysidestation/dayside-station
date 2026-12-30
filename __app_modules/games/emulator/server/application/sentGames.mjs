import { playedGameId } from '#shared/contracts/media/itemFormat.mjs';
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
 * @property {string|null} startedBy the sender's member id; null only when `player` is
 * @property {'resume'|'new'} start  `new` until the player's progress was reset for this send
 * @property {number} sentAt         the send, ms
 * @property {number} at             the send or the last accepted save, ms
 */

/** A game left running saves by itself, so saves alone must not keep a grant open. */
const LONGEST_MS = 12 * 60 * 60 * 1000;
/** A time further ahead than this means the clock was set back: the grant's age is unknown, so it has ended. */
const CLOCK_SKEW_MS = 60_000;
/** A game saves every 15 seconds; the store hears of it once a minute. */
const PERSIST_EVERY_MS = 60_000;

const norm = (id) => String(id ?? '').trim().toLowerCase();
/** The play meter's id for a page: a browser's own id without its colon (`meterDeviceFor`). */
const meterId = (id) => norm(id).replace(/[^a-z0-9_-]/g, '-');
const isText = (value) => typeof value === 'string' && value !== '';
const isPerson = (value) => value === null || isText(value);
/** Saves under a grant name the sender, so a send that opens a player's saves must have one. */
const saysWhoSent = ({ player, startedBy }) => !player || isText(startedBy);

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
    && isPerson(row.player) && isPerson(row.startedBy) && saysWhoSent(row) && ['resume', 'new'].includes(row.start)
    && Number.isFinite(row.sentAt) && Number.isFinite(row.at);

  try {
    const rows = store?.read() ?? [];
    if (!Array.isArray(rows)) throw new Error('not a list');
    const good = rows.filter(isGrant);
    for (const row of good) grants.set(row.sendId, Object.freeze(row));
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

  return {
    /** Remember a send. @param {Omit<SentGame, 'sentAt'|'at'>} grant */
    record({ sendId, screenId, system, gameId, catalogId, player, startedBy, start }) {
      if (!saysWhoSent({ player, startedBy })) {
        throw Object.assign(new Error('A game sent for a player must say who sent it'), { code: 'ESENDERREQUIRED' });
      }
      // The same send asked for again must not reset progress a second time.
      const again = grants.get(sendId)?.start === 'resume';
      const sentAt = now();
      grants.delete(sendId);
      grants.set(sendId, Object.freeze({
        sendId, screenId, system, gameId, catalogId, player, startedBy, start: again ? 'resume' : start, sentAt, at: sentAt,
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
    /** The latest game sent to a screen, whichever was saved last. @returns {SentGame|null} */
    newest: (screenId) => latest((grant) => norm(grant.screenId) === norm(screenId)),
    /**
     * The grant that opens this player's saves for this game on this screen: the send that is named, or else the latest.
     * @returns {SentGame|null}
     */
    find: ({ screenId, system, gameId, player, sendId = null }) => (norm(player) ? latest((grant) => norm(grant.screenId) === norm(screenId)
      && grant.system === system && grant.gameId === gameId && norm(grant.player) === norm(player)
      && (!sendId || grant.sendId === sendId)) : null),
    /**
     * Who sent the game a screen reports playing, and for whom.
     * @returns {{startedBy: string|null, player: string|null}|null}  null when nobody sent it there
     */
    sendFor({ deviceId, contentId }) {
      const grant = latest((sent) => meterId(sent.screenId) === meterId(deviceId)
        && playedGameId({ catalogId: sent.catalogId, system: sent.system, id: sent.gameId }) === contentId);
      return grant && { startedBy: grant.startedBy, player: grant.player };
    },
  };
}
