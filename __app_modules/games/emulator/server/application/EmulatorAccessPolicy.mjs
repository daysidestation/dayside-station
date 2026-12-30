/**
 * EmulatorAccessPolicy — who may fetch a ROM, drive a household effect, and
 * read or write a player's saves. The server decides; nothing the page sends
 * names the player on its own authority.
 *
 * A caller is what the auth pipeline already established for the request:
 *
 *   userId    a signed-in person (tokenResolver: Bearer token or the session cookie)
 *   screenId  a declared fleet screen (screenIdentityResolver: `X-Dayside-Device:
 *             fleet:<id>` naming a devices.yml entry, over the house network;
 *             under scoped sign-in a paired screen's own cookie says it, and the
 *             header counts for nothing)
 *
 * Neither is anonymous. The rules, in one place:
 *
 *   admitted    signed in, or a declared screen. Gets ROM tickets in the library,
 *               may fetch ROMs and list who has saves.
 *   effects     a declared screen named in effects.yml `screens:` only. A signed-in
 *               phone never reaches the garage lights.
 *   saves       a signed-in person reads and writes their OWN saves, and those of a
 *               player whose game they may start (a parent, their child's). A screen
 *               reads and writes the saves of the player a game was sent to it for,
 *               for that game only (sentGames.mjs). A screen known only by the name in its
 *               header must also be at home: a header can name any screen. A screen in settings
 *               `identityScreens` reads and writes the saves of a player whose
 *               fingerprint was matched recently (the house reader, relayed as
 *               fitness.identity.detected); each accepted save keeps that player's
 *               window open while they play. Anonymous play writes nothing.
 *
 * Whose saves: `user` is the player's member id in lower case, and names the save
 * folder. `req.user.sub`, the fingerprint reader's `userId` and a sent game's
 * `player` are all member ids (`Membership.personId`), never the storage key.
 *
 * See __docs/reference/gaming/emulator-progress.md ("Who may save").
 */

export const SCAN_WINDOW_MS = 10 * 60 * 1000;
/** How long a save keeps a player's saves open, by fingerprint or by a sent game (sentGames.mjs). */
export const PLAY_WINDOW_MS = 2 * 60 * 60 * 1000;

/** How far ahead of this clock a time may be and still count as now. */
const CLOCK_SKEW_MS = 5_000;

const norm = (id) => String(id ?? '').trim().toLowerCase();

/**
 * Players whose identity the house reader confirmed, and for how long.
 * A scan opens a short window to START (load or claim a save); a save the
 * policy accepts keeps it open for a play session. The scan window runs from
 * the moment of the scan (`at`), whenever its event arrives: a late, repeated or
 * out-of-order detection never opens a new window or shortens a longer one.
 */
export function createPlayerVerification({
  now = () => Date.now(), scanWindowMs = SCAN_WINDOW_MS, playWindowMs = PLAY_WINDOW_MS,
  store = null, logger = null, persistEveryMs = 60_000,
} = {}) {
  const seen = new Map(); // user -> { at, kind: 'scan' | 'play' }
  const savedAt = new Map(); // user -> when its play entry was last written
  // Kept across a restart (store): a deploy mid-game must not refuse the next save.
  try {
    const readAt = now();
    for (const [id, entry] of Object.entries(store?.read?.() ?? {})) {
      if (id && Number.isFinite(entry?.at) && entry.at <= readAt + CLOCK_SKEW_MS && (entry.kind === 'scan' || entry.kind === 'play')) seen.set(norm(id), { at: entry.at, kind: entry.kind });
    }
  } catch (err) {
    logger?.warn?.('emulator.access.players_unreadable', { error: err?.message });
  }
  const endOf = (entry) => entry.at + (entry.kind === 'scan' ? scanWindowMs : playWindowMs);
  const live = (entry, at) => at <= endOf(entry);
  function persist(at) {
    if (!store?.write) return;
    try {
      store.write(Object.fromEntries([...seen].filter(([, e]) => live(e, at))));
    } catch (err) {
      logger?.warn?.('emulator.access.players_write_failed', { error: err?.message });
    }
  }
  return {
    /** @returns {boolean} true when the scan opened or extended this player's window */
    recordScan(userId, scannedAt = now()) {
      const id = norm(userId);
      const current = now();
      if (!id || !Number.isFinite(scannedAt) || scannedAt > current + CLOCK_SKEW_MS) return false;
      const entry = { at: Math.min(scannedAt, current), kind: 'scan' };
      const known = seen.get(id);
      if (!live(entry, current) || (known && endOf(known) >= endOf(entry))) return false;
      seen.set(id, entry);
      persist(current);
      return true;
    },
    isVerified(userId, at = now()) {
      const entry = seen.get(norm(userId));
      if (!entry) return false;
      if (live(entry, at)) return true;
      seen.delete(norm(userId));
      return false;
    },
    recordPlay(userId, at = now()) {
      const id = norm(userId);
      if (!id) return;
      seen.set(id, { at, kind: 'play' });
      // A save every 15 s would rewrite the file every 15 s; once a minute is plenty.
      if (at - (savedAt.get(id) ?? -Infinity) >= persistEveryMs) {
        savedAt.set(id, at);
        persist(at);
      }
    },
  };
}

export class EmulatorAccessPolicy {
  #verification;
  #effectScreens;
  #identityScreens;
  #sentGames;
  #mayStartFor;
  #fromHome;
  #isPairedScreen;
  #logger;

  /**
   * @param {object} deps
   * @param {object} deps.verification      createPlayerVerification()
   * @param {() => string[]} deps.effectScreens    effects.yml `screens`
   * @param {() => string[]} deps.identityScreens  settings `identityScreens`
   * @param {object} [deps.sentGames]              createSentGames(); absent = no game is sent to a screen
   * @param {(senderId: string, playerId: string) => boolean} [deps.mayStartFor]  by member id
   * @param {(req: object) => boolean} [deps.fromHome]  whether a request certainly comes from the house (homeArrival.mjs)
   * @param {(req: object) => boolean} [deps.isPairedScreen]  whether the screen's own cookie proved which screen it is
   * @param {object} [deps.logger]
   */
  constructor({ verification, effectScreens = () => [], identityScreens = () => [], sentGames = null, mayStartFor = () => false, fromHome = () => false, isPairedScreen = () => false, logger = null }) {
    if (!verification?.isVerified) throw new Error('EmulatorAccessPolicy requires verification');
    this.#verification = verification;
    this.#effectScreens = effectScreens;
    this.#identityScreens = identityScreens;
    this.#sentGames = sentGames;
    this.#mayStartFor = mayStartFor;
    this.#fromHome = fromHome;
    this.#isPairedScreen = isPairedScreen;
    this.#logger = logger;
  }

  /**
   * The caller the auth pipeline established. `deviceId` is the device a signed-in person's page says it is on.
   * `screenCertain`: a screen that is paired, or at home, whoever is signed in on it. Any other only claims its
   * name: then the id merely picks among the games that person sent themselves.
   */
  callerOf(req) {
    const userId = typeof req?.user?.sub === 'string' && req.user.sub ? req.user.sub : null;
    const screenId = !userId && typeof req?.screen?.id === 'string' && req.screen.id ? req.screen.id : null;
    const paired = this.#isPairedScreen(req) ? req.screen?.id ?? null : null;
    const named = req?.deviceIdSource === 'header' ? req.deviceId.replace(/^fleet:/, '') : null;
    const deviceId = userId ? paired ?? named : null;
    const screenCertain = Boolean(screenId ?? deviceId) && (Boolean(paired) || this.#fromHome(req));
    return { userId, screenId, deviceId, screenCertain };
  }

  isAdmitted(caller) {
    return !!(caller?.userId || caller?.screenId);
  }

  /** @returns {{ ok: true } | { ok: false, status: number, code: string }} */
  effects(caller) {
    if (!caller?.screenId) return { ok: false, status: caller?.userId ? 403 : 401, code: 'effects_not_granted' };
    const screens = safeList(this.#effectScreens, this.#logger, 'effects');
    if (!screens.map(norm).includes(norm(caller.screenId))) return { ok: false, status: 403, code: 'effects_not_granted' };
    return { ok: true };
  }

  /**
   * Whose saves this request may touch. `requested` is the `?user=` the page
   * named; it is checked, never trusted. `grant` is the sent game this request belongs to, if any.
   *
   * A page names the send it plays under (`sendId`), and its save goes under that one, however many games were sent
   * since. When that send has ended, a newer send of the same game for the same player still lets the save in, so it
   * is not lost: `late`. Nobody then knows who started that play, and the newer send is neither named nor used.
   * @param {{ system: string, gameId: string }} game
   * @param {{ sendId?: string|null }} [page]
   * @returns {{ ok: true, user: string, grant: object|null, late?: true } | { ok: false, status: number, code: string }}
   */
  saveUser(caller, requested, game, { sendId = null } = {}) {
    const asked = norm(requested);
    if (caller?.userId) {
      const self = norm(caller.userId);
      const user = asked || self;
      const grant = this.#grantOf(caller, game, user, sendId);
      // Somebody else's sign-in on the screen a game was sent to: the send opens the saves, as with nobody signed in.
      if (user !== self && !(grant && caller.screenCertain) && !this.#mayStartFor(caller.userId, String(requested).trim())) {
        if (caller.screenCertain && sendId && this.#grantOf(caller, game, user)) return { ok: true, user, grant: null, late: true };
        return { ok: false, status: 403, code: 'save_identity_mismatch' };
      }
      return { ok: true, user, grant };
    }
    if (caller?.screenId) {
      if (!asked) return { ok: false, status: 400, code: 'player_required' };
      const grant = this.#grantOf(caller, game, asked, sendId);
      if (grant) return { ok: true, user: asked, grant };
      if (sendId && this.#grantOf(caller, game, asked)) return { ok: true, user: asked, grant: null, late: true };
      const screens = safeList(this.#identityScreens, this.#logger, 'identity').map(norm);
      // Whoever is there may save once the game is sent: it is the send that is missing, not a person.
      if (!screens.includes(norm(caller.screenId))) return { ok: false, status: 409, code: 'game_not_sent' };
      if (!this.#verification.isVerified(asked)) return { ok: false, status: 403, code: 'identity_not_verified' };
      return { ok: true, user: asked, grant: null };
    }
    return { ok: false, status: 401, code: 'identity_required' };
  }

  /**
   * A save the policy accepted: keep what allowed it open. Under a sent game that is the grant and never the
   * player's verification, which would open their saves on every fingerprint screen.
   * @param {{ caller: object, user: string, grant: object|null, late?: boolean }} who
   * @param {{ reset?: boolean }} [what]  the save put the player's progress back to the beginning
   */
  notePlay({ caller, user, grant, late = false }, { reset = false } = {}) {
    if (grant) {
      this.#sentGames.used(grant);
      if (reset) this.#sentGames.started(grant.sendId);
    } else if (caller?.screenId && user && !late) this.#verification.recordPlay(user);
  }

  /**
   * Who started the play a save comes from, by member id, and on which device. A screen without a grant plays for
   * the player whose finger it read. A signed-in person's device is the one their page says it is. Under a sent game
   * it is the sender, whoever is signed in on the screen.
   * `actor` is null when a late save's own send has ended: nobody knows.
   * @param {{ caller: object, user: string, grant: object|null, late?: boolean }} who
   * @returns {{ actor: string|null, deviceId: string|null }}
   */
  playedBy({ caller, user, grant, late = false }) {
    const actor = grant ? grant.startedBy : caller.userId ?? user;
    return { actor: late ? null : actor, deviceId: caller.screenId ?? caller.deviceId };
  }

  /** What the library tells the page about itself. `sent` is the game last sent to this screen. */
  viewer(caller) {
    return {
      userId: caller?.userId ?? null, screen: caller?.screenId ?? null, admitted: this.isAdmitted(caller),
      sent: this.#sentTo(caller),
    };
  }

  #grantOf(caller, game, player, sendId = null) {
    const grant = this.#sentGames?.find({ screenId: caller.screenId ?? caller.deviceId, ...game, player, sendId });
    return mayUse(caller, grant) ? grant : null;
  }

  #sentTo(caller) {
    const grant = this.#sentGames?.newest(caller?.screenId ?? caller?.deviceId);
    if (!mayUse(caller, grant)) return null;
    const { sendId, system, gameId, player, startedBy, start } = grant;
    return { sendId, system, gameId, player, startedBy, start };
  }
}

/** A sent game is for its screen, once that is certain, or for the signed-in person who sent it, wherever they are. */
function mayUse(caller, grant) {
  if (!grant) return false;
  if (caller.screenCertain) return true;
  if (caller.screenId) return false;
  return Boolean(grant.startedBy) && norm(grant.startedBy) === norm(caller.userId);
}

function safeList(read, logger, which) {
  try {
    const list = read();
    return Array.isArray(list) ? list.filter((s) => typeof s === 'string') : [];
  } catch (err) {
    logger?.warn?.('emulator.access.config_unreadable', { which, error: err?.message });
    return [];
  }
}

export default EmulatorAccessPolicy;
