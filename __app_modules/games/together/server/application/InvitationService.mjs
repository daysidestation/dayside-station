import { INVITE_TTL_MS, TITLES } from '../../portable/together.mjs';

/**
 * Invitations between two screens, for any title.
 *
 * One screen invites another to play a title. The invited screen sees the
 * invitation, and the answer (play, not now, or "I cannot play") ends it. Each
 * screen has at most one invitation out; a new one replaces it. A screen shows
 * one invitation at a time and the rest wait behind it in the order they came.
 *
 * Nothing here wakes a screen or looks at what the invited screen is doing: an
 * invitation only asks `screens.reach`. A screen that is off or unreachable
 * cannot be invited.
 *
 * Two screens that invite each other at once are one wish: for the same title
 * they get one game (the earlier invitation's inviter is the game's inviter);
 * for different titles the later invite is refused and the earlier one stands.
 *
 * In memory. Invitations go with the process; games are kept elsewhere.
 */

const TERMINAL = new Set(['accepted', 'declined', 'cancelled', 'expired', 'blocked', 'replaced']);

export class TogetherError extends Error {
  constructor(code, message, { status = 400, invitation, reason } = {}) {
    super(message || code);
    this.name = 'TogetherError';
    this.code = code;
    this.status = status;
    if (invitation) this.invitation = invitation;
    if (reason) this.reason = reason;
  }
}

const copy = (inv) => (inv ? structuredClone(inv) : null);

export class InvitationService {
  #screens;
  #games;
  #announcer;
  #clock;
  #idFactory;
  #logger;
  #ttlMs;
  #byId = new Map();

  constructor({
    screens, games, announcer, clock = Date.now, idFactory, logger = console, ttlMs = INVITE_TTL_MS,
  }) {
    if (typeof idFactory !== 'function') throw new Error('InvitationService requires idFactory');
    this.#screens = screens;
    this.#games = games;
    this.#announcer = announcer;
    this.#clock = clock;
    this.#idFactory = idFactory;
    this.#logger = logger;
    this.#ttlMs = ttlMs;
  }

  async invite({ title, from, to, timing }) {
    if (!TITLES.includes(title)) throw new TogetherError('unknown_title', `Unknown title: ${title}`);
    const fromName = this.#screens.nameOf(from?.screenId);
    const toName = this.#screens.nameOf(to);
    if (!fromName || !toName || from.screenId === to) {
      throw new TogetherError('screen_unavailable', 'Unknown screen', { status: 404, reason: 'unknown' });
    }
    const reach = await this.#screens.reach(to);
    if (!reach?.ok) {
      throw new TogetherError('screen_unavailable', `The screen is ${reach?.why ?? 'unreachable'}`, {
        status: 409, reason: reach?.why ?? 'unreachable',
      });
    }

    // From here to the end of the insert there is no await, so two invitations
    // arriving together cannot both pass the reverse-invitation check.
    this.#expireDue();
    const earlier = this.#waiting().find((i) => i.from.screenId === to && i.to.screenId === from.screenId);
    if (earlier && earlier.title !== title) {
      throw new TogetherError('earlier_invitation', 'That screen has already invited you', {
        status: 409, invitation: copy(earlier),
      });
    }

    const now = this.#clock();
    const inv = {
      id: this.#idFactory(),
      title,
      state: 'waiting',
      from: { screenId: from.screenId, screenName: fromName, player: from.player },
      to: { screenId: to, screenName: toName },
      createdAt: now,
      expiresAt: now + this.#ttlMs,
    };
    if (timing) inv.timing = timing;

    const touched = new Set([from.screenId, to]);
    for (const prev of this.#waiting()) {
      if (prev.from.screenId === from.screenId) {
        this.#end(prev, 'replaced', touched);
      }
    }
    this.#byId.set(inv.id, inv);

    if (earlier && earlier.state === 'waiting') {
      return this.#accept(earlier, inv, touched);
    }
    this.#announce('created', inv, touched);
    return copy(inv);
  }

  cancel(id, { by }) {
    const inv = this.#open(id);
    if (inv.from.screenId !== by) throw new TogetherError('wrong_screen', 'Only the inviter can cancel', { status: 409 });
    this.#end(inv, 'cancelled');
    return copy(inv);
  }

  async answer(id, { by, play, invitee }) {
    const inv = this.#open(id);
    if (inv.to.screenId !== by) throw new TogetherError('wrong_screen', 'Only the invited screen can answer', { status: 409 });
    if (!play) {
      inv.reason = 'Not this time';
      this.#end(inv, 'declined');
      return copy(inv);
    }
    const guest = invitee ?? { id: null, name: '', guest: true };
    return this.#start(inv, inv, { screenId: by, player: guest }, new Set([inv.from.screenId, by]));
  }

  report(id, { by, blocked }) {
    const inv = this.#open(id);
    if (inv.to.screenId !== by) throw new TogetherError('wrong_screen', 'Only the invited screen can report', { status: 409 });
    inv.reason = blocked?.reason;
    this.#end(inv, 'blocked');
    return copy(inv);
  }

  forScreen(screenId) {
    this.#expireDue();
    const shownTo = this.#waiting()
      .filter((i) => i.to.screenId === screenId)
      .sort((a, b) => a.createdAt - b.createdAt);
    const mine = [...this.#byId.values()]
      .filter((i) => i.from.screenId === screenId && i.state !== 'replaced')
      .sort((a, b) => b.createdAt - a.createdAt);
    return {
      shown: copy(shownTo[0]),
      queued: Math.max(0, shownTo.length - 1),
      out: copy(mine[0]),
    };
  }

  sweep() {
    this.#expireDue();
    for (const inv of this.#byId.values()) {
      if (TERMINAL.has(inv.state) && this.#clock() - inv.endedAt >= this.#ttlMs) this.#byId.delete(inv.id);
    }
  }

  // --- internals ---

  #waiting() {
    return [...this.#byId.values()].filter((i) => i.state === 'waiting');
  }

  #expireDue() {
    const now = this.#clock();
    for (const inv of this.#waiting()) {
      if (now >= inv.expiresAt) this.#end(inv, 'expired');
    }
  }

  /** The invitation, if it can still be acted on; otherwise the reason it cannot. */
  #open(id) {
    this.#expireDue();
    const inv = this.#byId.get(id);
    if (!inv) throw new TogetherError('not_found', 'No such invitation', { status: 404 });
    if (inv.state === 'expired') throw new TogetherError('expired', 'The invitation has expired', { status: 410 });
    if (inv.state !== 'waiting') throw new TogetherError('already_answered', 'Already answered', { status: 409 });
    return inv;
  }

  #end(inv, state, touched) {
    inv.state = state;
    inv.endedAt = this.#clock();
    this.#announce(state, inv, touched ?? new Set([inv.from.screenId, inv.to.screenId]));
  }

  #announce(event, inv, screens) {
    this.#announcer.changed(event, copy(inv));
    for (const id of screens) this.#announcer.screenChanged(id);
  }

  /** Two screens asked each other for the same title: one game, the earlier asker leads. */
  async #accept(first, second, touched) {
    const [a, b] = [first, second].sort((x, y) => (
      x.createdAt - y.createdAt || (x.from.screenId < y.from.screenId ? -1 : 1)
    ));
    await this.#start(a, [a, b], { screenId: b.from.screenId, player: b.from.player }, touched);
    return copy(second);
  }

  /**
   * Start the game for `lead`'s invitation. The invitations are marked accepted
   * before the await, so a second answer cannot start a second game.
   */
  async #start(lead, group, invitee, touched) {
    const all = Array.isArray(group) ? group : [group];
    for (const inv of all) inv.state = 'accepted';
    const inviter = { screenId: lead.from.screenId, player: lead.from.player };
    if (lead.timing) inviter.timing = lead.timing;
    let started;
    try {
      started = await this.#games.start({ title: lead.title, inviter, invitee });
    } catch (err) {
      this.#logger.error?.('together.game.start_failed', { id: lead.id, error: err?.message });
      for (const inv of all) {
        inv.reason = 'The game could not start';
        this.#end(inv, 'blocked', touched);
      }
      throw new TogetherError('game_unavailable', 'The game could not start', { status: 502 });
    }
    for (const inv of all) {
      inv.gameId = started.gameId;
      this.#end(inv, 'accepted', touched);
    }
    return copy(lead);
  }
}
