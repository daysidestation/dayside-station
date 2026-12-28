const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const DAY = 86_400_000;

function refuse(status, message) { return Object.assign(new Error(message), { status }); }

/** What a recorder says about one sitting at the piano. Who played is never part of it: a recorder cannot know. */
function summary(id, input, now) {
  const started = Date.parse(input?.started);
  const lastPlayed = Date.parse(input?.lastPlayed);
  if (!Number.isFinite(started) || !Number.isFinite(lastPlayed) || lastPlayed < started || lastPlayed - started > DAY) {
    throw refuse(400, 'started and lastPlayed must be times, in order and within a day');
  }
  if (lastPlayed > now + 5 * 60_000) throw refuse(400, 'lastPlayed is in the future');
  if (!Number.isSafeInteger(input.notes) || input.notes < 1) throw refuse(400, 'notes must be a whole number above 0');
  const instrument = typeof input.instrument === 'string' ? input.instrument.trim().slice(0, 80) : '';
  return {
    id, started: new Date(started).toISOString(), lastPlayed: new Date(lastPlayed).toISOString(),
    notes: input.notes, instrument: instrument || null,
  };
}

/**
 * Sittings at the piano, each kept once under the ID its recorder gave it. A session belongs to nobody until a person
 * says it was theirs, and only then is it in that person's Lifelog.
 */
export class PianoSessions {
  constructor({ store, clock = Date.now, logger = null }) {
    if (!store) throw new Error('PianoSessions requires store');
    this.store = store;
    this.clock = clock;
    this.logger = logger;
  }

  /** Safe to repeat: a resent session replaces itself, and keeps its player. */
  record(id, input) {
    if (!ID.test(id)) throw refuse(400, 'Invalid session ID');
    const session = summary(id, input, this.clock());
    const player = this.store.find(id)?.player ?? null;
    this.store.save({ ...session, player });
    this.logger?.info?.('piano.session.recorded', { sessionId: id, notes: session.notes, assigned: Boolean(player) });
    return { ...session, player };
  }

  /** A person speaks only for themselves: they take an unclaimed session, or let go of their own. */
  claim(id, userId, mine) {
    if (!userId) throw refuse(403, 'Sign in to say who played');
    if (typeof mine !== 'boolean') throw refuse(400, 'mine must be true or false');
    const session = ID.test(id) ? this.store.find(id) : null;
    if (!session) throw refuse(404, 'Session not found');
    if (session.player && session.player !== userId) throw refuse(409, 'Someone else said they played this');
    const player = mine ? userId : null;
    if (player !== session.player) {
      this.store.save({ ...session, player });
      this.logger?.info?.('piano.session.claimed', { sessionId: id, assigned: mine });
    }
    return { ...session, player };
  }

  /** The Lifelog's view: one person's own sessions that started in this span, oldest first. */
  read({ username, from, to }) {
    if (!username) return [];
    return this.store.between(from, to).filter(session => session.player === username);
  }
}

export default PianoSessions;
