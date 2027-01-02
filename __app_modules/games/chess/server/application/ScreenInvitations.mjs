import { LiveChessError } from "./LiveChessService.mjs";

export const INVITATION_TIMING = Object.freeze({
  /** An invitation nobody answers runs out after this long. */
  expiresAfterMs: 120_000,
  /** A screen that has not checked in this recently is off, asleep or not reachable. */
  screenAwayAfterMs: 10_000,
  /** An answered, cancelled or expired invitation is still served (so the inviter is told) this long. */
  forgetAfterMs: 120_000,
});

/** What each ending is called in the invitation's `state`. */
const ENDED = new Set(['accepted', 'declined', 'cancelled', 'expired', 'replaced', 'gone']);

const cleanPlayer = (player) => {
  const id = typeof player?.id === 'string' ? player.id.trim() : '';
  if (!id || id.length > 64 || /[\s/\\]/.test(id)) return null;
  const name = typeof player?.name === 'string' && player.name.trim() ? player.name.trim().slice(0, 40) : id;
  return { id, name };
};

const invalid = (message) => new LiveChessError('invalid_invitation', message, { status: 400 });

/**
 * One way to wait, invite and answer, for every two-player piano game.
 *
 * The screens of the house (the piano, the office) check in every second with `hello`: that is how a screen is known to
 * be on, who is signed in there, and how an invitation reaches it. An invitation is one screen asking another to play
 * one title. The inviting screen has already offered the live game (`gameId`); answering Play seats the answering player
 * in that game, so the game itself is the one live game with its sync, away marks and restart handling.
 *
 * An invitation is pending until it is answered, cancelled, replaced by the same screen's next one, or runs out. A
 * screen shows one invitation at a time: the oldest pending one for it. Whatever ends an unanswered invitation also
 * withdraws the open game behind it.
 *
 * In memory, like the live games.
 */
export class ScreenInvitations {
  /** screenId → { id, name, player, seenAt } */
  #seen = new Map();
  #invitations = new Map();
  #n = 0;
  #screens; #titles; #liveChess; #clock; #logger; #timing;

  /**
   * @param {Object} deps
   * @param {{ id: string, name: string }[]} deps.screens  the screens a game can be played on
   * @param {string[]} [deps.titles]  the games that can be invited to
   * @param {Object} deps.liveChess  join(id, { player, deviceId }), leave(id, { by }), get(id)
   */
  constructor({ screens, titles = ['chess'], liveChess, clock = () => Date.now(), logger = null, timing = {} }) {
    if (!Array.isArray(screens) || !screens.length) throw new Error('ScreenInvitations requires screens');
    if (!liveChess) throw new Error('ScreenInvitations requires liveChess');
    this.#screens = screens;
    this.#titles = titles;
    this.#liveChess = liveChess;
    this.#clock = clock;
    this.#logger = logger;
    this.#timing = { ...INVITATION_TIMING, ...timing };
  }

  get timing() { return this.#timing; }

  /**
   * A screen checks in. It says who is signed in there. The answer is everything that screen needs: the other screens
   * and whether each can be invited, the invitation to answer, and the invitation it sent.
   */
  hello(screenId, { player = null, title = null } = {}) {
    const screen = this.#screenOf(screenId);
    this.#seen.set(screenId, { ...screen, player: cleanPlayer(player), seenAt: this.#clock() });
    return this.#view(screenId, title);
  }

  /** The same view, without checking in (the answer to an action). */
  view(screenId, { title = null } = {}) {
    this.#screenOf(screenId);
    return this.#view(screenId, title);
  }

  /**
   * One screen asks another to play. `gameId` is the live game the inviting player has offered. A screen has one
   * invitation out at a time: this replaces the last. When the other screen has asked this one for the same title a
   * moment ago, both are put in that one game instead of waiting on each other (`crossed`).
   */
  async invite({ title, from, to, player, gameId } = {}) {
    if (!this.#titles.includes(title)) throw invalid('That game cannot be invited to');
    const who = cleanPlayer(player);
    if (!who) throw invalid('An inviting player is required');
    if (typeof gameId !== 'string' || !gameId) throw invalid('A game is required');
    if (from === to) throw invalid('A screen cannot invite itself');
    const fromScreen = this.#screenOf(from);
    const toScreen = this.#screenOf(to);
    this.#sweep();
    if (!this.#here(to)) {
      throw new LiveChessError('screen_unavailable', `The ${toScreen.name.toLowerCase()} is off`, { status: 409 });
    }
    const crossing = this.#pending().find((each) => each.from.screenId === to && each.to.screenId === from && each.title === title);
    if (crossing) return this.#cross(crossing, { from: fromScreen, player: who, gameId });
    for (const earlier of this.#pending()) {
      // The same game asked again keeps its offer.
      if (earlier.from.screenId === from) this.#end(earlier, 'replaced', { withdraw: earlier.gameId !== gameId });
    }
    const now = this.#clock();
    const invitation = {
      id: `inv-${++this.#n}-${now.toString(36)}`,
      title,
      state: 'pending',
      from: { screenId: from, screenName: fromScreen.name, player: who },
      to: { screenId: to, screenName: toScreen.name },
      gameId,
      createdAt: now,
      expiresAt: now + this.#timing.expiresAfterMs,
      endedAt: null,
    };
    this.#invitations.set(invitation.id, invitation);
    this.#log('info', 'chess.invitation.sent', { id: invitation.id, title, from, to, gameId });
    return this.#shown(invitation);
  }

  /**
   * The invited screen answers. Play seats `player` (or the screen's guest) in the inviter's game and starts it on both
   * screens. `reason` says why a no was not a choice (games are locked there).
   */
  async answer(id, { screenId, yes, player = null, reason = null } = {}) {
    if (typeof yes !== 'boolean') throw invalid('An answer is yes or no');
    this.#sweep();
    const invitation = this.#find(id);
    if (invitation.to.screenId !== screenId) {
      throw new LiveChessError('not_your_invitation', 'That invitation is for another screen', { status: 403 });
    }
    if (invitation.state !== 'pending') {
      // The same answer again.
      if ((yes && invitation.state === 'accepted') || (!yes && invitation.state === 'declined')) return this.#shown(invitation);
      throw new LiveChessError('not_pending', `This invitation is ${invitation.state}`, { game: null });
    }
    if (!yes) {
      if (typeof reason === 'string' && reason) invitation.reason = reason.slice(0, 80);
      this.#end(invitation, 'declined');
      this.#log('info', 'chess.invitation.declined', { id, reason: invitation.reason ?? null });
      return this.#shown(invitation);
    }
    const guest = cleanPlayer(player) ?? { id: 'guest', name: 'Guest' };
    let game;
    try {
      game = await this.#liveChess.join(invitation.gameId, { player: guest, deviceId: screenId });
    } catch (error) {
      invitation.state = 'gone';
      invitation.endedAt = this.#clock();
      this.#log('warn', 'chess.invitation.game-gone', { id, error: error?.message });
      throw error;
    }
    if (game?.state !== 'playing') {
      // Whoever this is has not been let in (not of the household, nobody to vouch for them).
      await this.#withdraw(invitation);
      invitation.state = 'gone';
      invitation.endedAt = this.#clock();
      throw new LiveChessError('cannot_play', `${guest.name} cannot join this game`, { status: 409 });
    }
    invitation.to.player = guest;
    invitation.state = 'accepted';
    invitation.endedAt = this.#clock();
    this.#log('info', 'chess.invitation.accepted', { id, gameId: invitation.gameId, guest: guest.id });
    return this.#shown(invitation);
  }

  /** The inviting screen takes it back. */
  async cancel(id, { screenId } = {}) {
    const invitation = this.#find(id);
    if (invitation.from.screenId !== screenId) {
      throw new LiveChessError('not_your_invitation', 'That invitation was sent from another screen', { status: 403 });
    }
    if (invitation.state === 'pending') {
      this.#end(invitation, 'cancelled');
      this.#log('info', 'chess.invitation.cancelled', { id });
    }
    return this.#shown(invitation);
  }

  // --- internals ---

  #screenOf(screenId) {
    const screen = this.#screens.find(({ id }) => id === screenId);
    if (!screen) throw new LiveChessError('no_such_screen', 'No such screen', { status: 404 });
    return screen;
  }

  #here(screenId) {
    const seen = this.#seen.get(screenId);
    return Boolean(seen) && this.#clock() - seen.seenAt < this.#timing.screenAwayAfterMs;
  }

  #find(id) {
    this.#sweep();
    const invitation = this.#invitations.get(id);
    if (!invitation) throw new LiveChessError('not_found', 'No such invitation', { status: 404 });
    return invitation;
  }

  #pending() {
    return [...this.#invitations.values()].filter((each) => each.state === 'pending');
  }

  /** Runs out what nobody answered, and forgets what has been told long enough. */
  #sweep() {
    const now = this.#clock();
    for (const invitation of this.#invitations.values()) {
      if (invitation.state === 'pending' && now >= invitation.expiresAt) {
        this.#end(invitation, 'expired');
        this.#log('info', 'chess.invitation.expired', { id: invitation.id });
      } else if (invitation.state === 'pending' && !this.#isOpen(invitation.gameId)) {
        // The inviter left, or the game was taken back: nobody is waiting any more.
        this.#end(invitation, 'cancelled');
        this.#log('info', 'chess.invitation.withdrawn', { id: invitation.id });
      } else if (ENDED.has(invitation.state) && now - invitation.endedAt > this.#timing.forgetAfterMs) {
        this.#invitations.delete(invitation.id);
      }
    }
  }

  #isOpen(gameId) {
    try { return this.#liveChess.get(gameId).state === 'open'; } catch { return false; }
  }

  #end(invitation, state, { withdraw = true } = {}) {
    invitation.state = state;
    invitation.endedAt = this.#clock();
    if (withdraw) void this.#withdraw(invitation);
  }

  /** The offer behind an invitation nobody took is withdrawn, so no screen is left holding an open game. */
  async #withdraw(invitation) {
    try {
      const game = this.#liveChess.get(invitation.gameId);
      if (game.state === 'open') await this.#liveChess.leave(invitation.gameId, { by: invitation.from.player.id });
    } catch { /* the game is gone already */ }
  }

  async #cross(theirs, { from, player, gameId }) {
    let game;
    try {
      game = await this.#liveChess.join(theirs.gameId, { player, deviceId: from.id });
    } catch {
      game = null;
    }
    if (game?.state !== 'playing') {
      throw new LiveChessError('crossed_failed', `${theirs.from.screenName} has just asked, and could not be joined`, { status: 409 });
    }
    theirs.state = 'accepted';
    theirs.endedAt = this.#clock();
    theirs.to.player = player;
    void this.#withdraw({ gameId, from: { player } });
    this.#log('info', 'chess.invitation.crossed', { id: theirs.id, gameId: theirs.gameId, ownGameId: gameId });
    return { ...this.#shown(theirs), crossed: true };
  }

  #shown(invitation) {
    const { id, title, state, from, to, gameId, createdAt, expiresAt, reason = null } = invitation;
    return { id, title, state, from, to, gameId, createdAt, expiresAt, reason, at: this.#clock() };
  }

  #view(screenId, title) {
    this.#sweep();
    const others = this.#screens.filter(({ id }) => id !== screenId).map(({ id, name }) => {
      const seen = this.#seen.get(id);
      const available = this.#here(id);
      return {
        id, name, available,
        player: available ? seen.player : null,
        ...(available ? {} : { reason: `The ${name.toLowerCase()} is off` }),
      };
    });
    const mine = [...this.#invitations.values()].sort((a, b) => a.createdAt - b.createdAt);
    const incoming = mine.find((each) => each.to.screenId === screenId && each.state === 'pending') ?? null;
    const outgoing = [...mine].reverse().find((each) => each.from.screenId === screenId) ?? null;
    return {
      screens: others,
      incoming: incoming && this.#shown(incoming),
      outgoing: outgoing && this.#shown(outgoing),
      waiting: mine.filter((each) => each.to.screenId === screenId && each.state === 'pending' && (!title || each.title === title)).length,
    };
  }

  #log(level, event, facts) { this.#logger?.[level]?.(event, facts); }
}

export default ScreenInvitations;
