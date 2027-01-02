/**
 * Two rooms, one chess game: the piano invites the office, the office answers with piano keys only, and both play by
 * chords. Nothing is touched at the office: it has no touch screen.
 *
 *   dscli device test tests/devices/chess-piano-office.mjs --allow-write \
 *     --set piano=PIANO_SCREEN,office=OFFICE_SCREEN,host=MEMBER_AT_THE_PIANO
 *
 * It runs Not now first, then Play: the office is back where it was after Not now, and after Play both screens show
 * the board. Each side plays one move by its keys. Then the piano leaves, and the office is told.
 *
 * The piano's page is in test mode, so school first, the curfew, game time and the exercise before a match do not stop
 * it. A game that is left has no result, so no board-game day is recorded.
 */
import { keysFor } from './chess-tablet-piano.mjs';

export const devices = ({ piano = 'yellow-room-tablet', office = 'office-tv' }) => [piano, office];

/** The answer keys: each a tap of one key alone. */
const PLAY = 96; // C7
const NOT_NOW = 91; // G6
const HOLD = 450;
const press = (notes, at = 0) => notes.map(note => ({ note, ms: HOLD, velocity: 90, ...(at && { at }) }));
const EDGE = axis => `.chess-board__${axis}-axis .chess-staff-label, .chess-board__${axis}-axis .chess-board__axis-label:not(:has(.chess-staff-label))`;

export default async ({ screen, step, picture, until, after, settings }) => {
  const { piano: pianoId = 'yellow-room-tablet', office: officeId = 'office-tv', host } = settings;
  if (!host) throw new Error('Say who plays at the piano: --set host=…');
  const piano = screen(pianoId), office = screen(officeId);
  const square = at => `.chess-board__square[data-square="${at}"]`;
  const texts = async (on, css) => (await on.page(css)).has;
  const stands = (on, at, piece) => until(async () => (await texts(on, square(at))).some(name => name.startsWith(at) && (piece ? name.includes(piece) : !name.includes('—'))),
    { within: 15_000, what: `${piece ?? 'nothing'} on ${at} of ${on.id}` });
  const keys = (on, at) => until(async () => keysFor(at, { squares: await texts(on, '.chess-board__square'), files: await texts(on, EDGE('file')), ranks: await texts(on, EDGE('rank')) }),
    { what: `the edges of the board on ${on.id}` });
  // Shown and taking keys: a key struck in the invitation's first 700 ms is not an answer (it was meant for what was
  // there before), so the keys are played only once the layer says it takes them.
  const invitation = on => until(async () => (await texts(on, '.game-invitation[data-armed="true"]')).length > 0, { within: 5_000, every: 250, what: `the invitation on ${on.id}, taking keys` });
  const gone = on => until(async () => (await texts(on, '.game-invitation')).length === 0, { within: 5_000, what: `the invitation to leave ${on.id}` });

  await piano.command('screen-on');
  const pianoHome = (await until(() => piano.page(), { within: 30_000, what: 'the piano to wake' })).path;
  const officeHome = (await until(() => office.page(), { within: 30_000, what: 'the office page' })).path;
  // Loading another page over a game logs no game.unmount, and the deploy gate then counts the piano as in use.
  // Leave through the app first: the board's exit button, or the lobby's Games breadcrumb.
  after(() => piano.open(pianoHome));
  after(async () => {
    if ((await texts(piano, '.chess-board__square')).length) await piano.touch({ css: '.piano-exit-button' });
    if ((await piano.page()).path.startsWith('/piano/games/chess')) await piano.touch('Games');
  });

  await step('the piano opens chess, and its lobby offers the office', async () => {
    await piano.open(`/piano/games/chess?user=${encodeURIComponent(host)}`, { test: true });
    await piano.sees('Invite the office', { within: 30_000 });
    await piano.sees('Play the computer');
  });

  await step('the piano invites the office, which shows it at once', async () => {
    await piano.touch('Invite the office');
    await piano.sees('Waiting for the office', { within: 10_000 });
    await invitation(office);
    await office.sees('wants to play chess');
  });

  await step('G6 at the office says not now, and the office is back where it was', async () => {
    await office.notes(press([NOT_NOW]));
    await piano.sees('Not this time', { within: 10_000 });
    await gone(office);
    const { path } = await office.page();
    if (path !== officeHome) throw new Error(`The office was on ${officeHome} and is on ${path} after Not now`);
  });

  await step('the piano asks again, and C7 at the office plays', async () => {
    await piano.touch('Ask again');
    await invitation(office);
    await office.notes(press([PLAY]));
    await Promise.all([piano, office].map(on => stands(on, 'e2', 'wP')));
  });

  const pianoIsWhite = await step('who plays white', async () => /You play White|Yours \(White\)/.test((await piano.page()).text));
  const [first, second] = pianoIsWhite ? [piano, office] : [office, piano];
  for (const [mover, other, from, to] of [[first, second, 'e2', 'e4'], [second, first, 'e7', 'e5']]) {
    await step(`${mover.id} plays ${from} to ${to} by its keys, and ${other.id} shows it`, async () => {
      const piece = /— (\w+)/.exec((await texts(mover, square(from)))[0])?.[1];
      const held = async () => (await texts(mover, '.chess-board__square--held')).some(name => name.startsWith(from));
      const from_ = await keys(mover, from);
      await mover.notes([...press(from_), ...press(from_, HOLD + 150)]);
      await until(held, { within: 4_000, what: `${from} held on ${mover.id}` });
      await mover.notes(press(await keys(mover, to)));
      for (const on of [mover, other]) { await stands(on, to, piece); await stands(on, from, null); }
    });
  }
  await picture('board');

  await step('the piano leaves, and the office is told', async () => {
    await piano.touch({ css: '.piano-exit-button' });
    await office.sees('left', { within: 15_000 });
  });
};
