import { LiveChessService } from '../../../server/application/LiveChessService.mjs';

/** The secret of the piano in these tests, sent with its offers. */
export const PIANO_KEY = 'piano-key-0123456789';

/** What the station answers about one person's school day: nothing at all for somebody School does not track. */
function schoolDay(people, query) {
  const id = query.get('subjectId');
  const person = people.find((row) => row.id === id);
  if (query.get('capabilityId') !== 'piano.games' || !person || person.adult || person.school === 'unknown') return [];
  const done = person.school !== 'left';
  return [{
    capabilityId: 'piano.games', gateId: 'school.day-complete', subject: { kind: 'learner', id },
    period: { kind: 'interval', id: 'school-day:2026-12-15', startsAt: Date.now() - 1000, endsAt: Date.now() + 86_400_000 },
    decision: done ? 'granted' : 'denied', basisState: done ? 'satisfied' : 'unsatisfied', degraded: false,
  }];
}

/**
 * A station for the page tests: the real referee behind the live chess routes. `restart()` loses every game, as a
 * restart does, `restore()` is the piano handing its game back, `down` makes every request fail, and while it is
 * `deaf` no page hears of a change. `slowJoins` holds back the answers to a join, which has been made by then.
 * `outsiders` are ids of no household member.
 * `slowScreens` holds back the answers to reads of the screens, each with what was true when it was asked.
 * `people` are the household: `{ id, name, adult, school }`. An adult has no school day. A child's is done unless `school`
 * says `'left'` or `'unknown'`.
 * `tvs` are the screens of the house: `{ id, name, state, busy }`, with the state the station reports for the game.
 */
export function chessStation({ people = [] } = {}) {
  const requests = [];
  let next = 0;
  let tell = () => {};
  const referee = () => new LiveChessService({
    idFactory: () => `g${next += 1}`,
    isHousehold: (id) => !id.startsWith('visitor-') && !station.outsiders.includes(id),
    // Not one-way like the station's. These tests only need it to be right or wrong.
    seal: (text) => [...text].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7).toString(36),
    announcer: { changed: (event, game) => { station.heard(event, game); if (!station.deaf) tell({ topic: 'chess-live', event, game: JSON.parse(JSON.stringify(game)) }); } },
  });
  const station = {
    requests, people, outsiders: [], down: false, deaf: false, slowScreens: null, slowJoins: null, tvs: [], chess: referee(),
    /** What else on the station hears of every change. */
    heard() {},
    /** Answers whoever was listening before. */
    onMessage(listener) { const before = tell; tell = listener; return before; },
    /** A child at the piano offers a game. */
    offer: (host = { id: 'alex', name: 'Alex' }) => station.chess.offer({ host, deviceId: 'piano', key: PIANO_KEY }),
    /** The piano asks for the next game of the same two. */
    rematch: (id) => station.chess.offer({ host: { id: 'alex', name: 'Alex' }, key: PIANO_KEY, rematch: { id, key: PIANO_KEY } }),
    /** The child at the piano answers the visitor who asked first. */
    answer: (id, yes) => station.chess.answer(id, { key: PIANO_KEY, visitor: station.chess.get(id).asking[0].id, yes }),
    writes: () => requests.filter(({ method }) => method !== 'GET'),
    restart() { station.chess = referee(); },
    restore: ({ id, host, guest, moves }) => station.chess.offer({
      host, key: PIANO_KEY, restore: { id, guest, hostColor: host.color, moves },
    }),
  };
  const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  station.fetch = async (url, { method = 'GET', body } = {}) => {
    const path = String(url);
    if (path.startsWith('/api/v1/household/roster')) return answer(200, { users: station.people });
    if (path === '/api/v1/piano/users') return answer(200, { users: station.people.map(({ id, name, adult }) => ({ id, name, schoolLearner: !adult })) });
    if (path.startsWith('/api/v1/entitlements?')) return answer(200, { items: schoolDay(station.people, new URLSearchParams(path.split('?')[1])) });
    const live = path.match(/^\/api\/v1\/piano-games\/chess\/live(?:\/([^/]+)(?:\/(\w+))?)?$/);
    if (!live) return answer(404, {});
    requests.push({ method, path, body: body ? JSON.parse(body) : null });
    if (station.down) throw new TypeError('Failed to fetch');
    const [, id, action] = live;
    try {
      if (action === 'screens') {
        station.chess.get(id);
        if (method === 'POST') {
          const { screenId, replace } = JSON.parse(body);
          const tv = station.tvs.find((row) => row.id === screenId);
          if (tv.busy && !replace) return answer(409, { error: 'screen_busy' });
          tv.state = 'opening';
        }
        const screens = answer(200, { screens: station.tvs.map(({ id: tv, name, state = null }) => ({ id: tv, name, state })) });
        if (method === 'GET') await station.slowScreens;
        return screens;
      }
      if (!id && method === 'POST') return answer(200, { game: await station.chess.offer(JSON.parse(body), { fromRequest: true }) });
      if (!id) return answer(200, { games: station.chess.list() });
      const game = await (action ? station.chess[action](id, JSON.parse(body)) : station.chess.get(id));
      if (action === 'join') await station.slowJoins;
      return answer(200, { game });
    } catch (error) {
      return answer(error.status ?? 500, { error: error.code, game: error.game ?? null });
    }
  };
  return station;
}

/** A game under way between a household player at the piano and a guest. */
export async function gameUnderWay(chess, { host = { id: 'alex', name: 'Alex' }, guest = { id: 'robin', name: 'Robin' }, moves = [] } = {}) {
  const { id } = await chess.offer({ host, deviceId: 'piano' });
  await chess.join(id, { player: guest });
  for (const [ply, [from, to]] of moves.entries()) await chess.move(id, { by: ply % 2 ? guest.id : host.id, ply, from, to });
  return id;
}
