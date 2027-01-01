/**
 * Two players, two screens: one plays chess on the children's tablet by touch, the other at the piano by its keys.
 *
 *   dscli device test tests/devices/chess-tablet-piano.mjs --allow-write \
 *     --set piano=PIANO_DEVICE,host=MEMBER_AT_THE_PIANO,guest=MEMBER_ON_THE_TABLET
 *
 * The piano player reads the board's edges as that member does: chord names, or notes on a staff. White changes hands
 * with every game, so either may begin.
 *
 * Both pages are in test mode, so school first, the curfew, game time and the exercise before a match do not stop it, and
 * no minutes are counted. It plays the opening and then leaves. A game that is left has no result, so no board-game day
 * is recorded.
 */
import { PITCH_CLASSES, chordMidiNotes } from '../../__app_modules/learning/piano/cli/piano-chess.cli.mjs';

export const devices = ({ tablet = 'tablet', piano = 'piano' }) => [tablet, piano];

/** White, black, white … */
const MOVES = [['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3'], ['b8', 'c6'], ['f1', 'c4'], ['g8', 'f6']];
const HOLD = 450;
const press = (notes, at = 0) => notes.map(note => ({ note, ms: HOLD, velocity: 90, ...(at && { at }) }));
const EDGE = axis => `.chess-board__${axis}-axis .chess-staff-label, .chess-board__${axis}-axis .chess-board__axis-label:not(:has(.chess-staff-label))`;
const midiOf = name => { const [, pitch, octave] = /^([A-G][b#]?)(\d)$/.exec(name); return PITCH_CLASSES[pitch] + 12 * (Number(octave) + 1); };

/** The keys for a square: what its column says and what its row says. */
export function keysFor(square, { squares, files, ranks }) {
  if (files.length !== 8 || ranks.length !== 8 || ![...files, ...ranks].every(Boolean)) throw new Error(`The edges of the board say ${files.join()} and ${ranks.join()}`);
  const at = squares.findIndex(name => name.startsWith(square));
  const [file, rank] = [files[at % 8], ranks[Math.floor(at / 8)]];
  if (/\d/.test(file)) return [file, rank].flatMap(names => names.split(' ')).map(midiOf);
  return chordMidiNotes(`${file}${rank === 'maj' ? '' : rank}`);
}

export default async ({ screen, step, picture, until, after, settings }) => {
  const { tablet: tabletId = 'tablet', piano: pianoId = 'piano', host, guest } = settings;
  if (!host || !guest) throw new Error('Say who plays: --set host=…,guest=…');
  const tablet = screen(tabletId), piano = screen(pianoId);
  const square = at => `.chess-board__square[data-square="${at}"]`;
  const texts = async (on, css) => (await on.page(css)).has;
  const stands = (on, at, piece) => until(async () => (await texts(on, square(at))).some(name => name.startsWith(at) && (piece ? name.includes(piece) : !name.includes('—'))),
    { within: 15_000, what: `${piece ?? 'nothing'} on ${at} of ${on.id}` });
  // The edges stay blank until this player's map has been dealt, and it may be dealt again every turn.
  const keys = at => until(async () => keysFor(at, { squares: await texts(piano, '.chess-board__square'), files: await texts(piano, EDGE('file')), ranks: await texts(piano, EDGE('rank')) }),
    { what: 'the edges of the board' });

  // A piano nobody plays has its screen off. Nothing can be seen on it then, and its picture is black.
  await piano.command('screen-on');
  // Back to the very page it was on: the address may carry the device's name.
  // A page that slept with its screen takes a few seconds to answer.
  const home = (await until(() => piano.page(), { within: 30_000, what: 'the piano to wake' })).path;
  // Loading another page would leave the game on the server, to be taken up again. Leaving is the way out on the board.
  const leave = async () => {
    if ((await texts(piano, '.piano-live-chess')).length) await piano.touch('Leave');
    else if ((await texts(piano, '.chess-board__square')).length) await piano.touch({ css: '.piano-exit-button' });
    else return;
    // The piano also reports that the game is over, and the station counts it as in use until then.
    await piano.sees('Flashcards');
    await new Promise(done => setTimeout(done, 3_000));
  };

  await step('the piano offers a game to a friend', async () => {
    after(() => piano.open(home));
    after(leave);
    await piano.open(`/piano/games/chess-live?user=${encodeURIComponent(host)}`, { test: true });
    await piano.sees('Waiting for a friend', { within: 30_000 });
  });
  await step('the tablet shows the offer, and a finger on Join takes it', async () => {
    after(() => tablet.key('back'));
    await tablet.open(`/tablet/kid/${encodeURIComponent(guest)}`, { test: true });
    // A finished game stays on the page until it is put away.
    const word = await until(async () => { const { controls } = await tablet.page(); return ['Join', 'Done'].find(name => controls.some(row => row.name === name)); },
      { within: 30_000, what: 'Join on the tablet' });
    if (word === 'Done') await tablet.touch('Done');
    await tablet.touch('Join', { within: 30_000 });
  });
  const pianoIsWhite = await step('both screens show the board', async () => {
    await Promise.all([tablet, piano].map(on => stands(on, 'e2', 'wP')));
    return /You play Black/.test((await tablet.page()).text);
  });

  const again = [];
  for (const [ply, [from, to]] of MOVES.entries()) {
    const byKeys = (ply % 2 === 0) === pianoIsWhite, [mover, other] = byKeys ? [piano, tablet] : [tablet, piano];
    await step(`${byKeys ? 'the piano plays' : 'the tablet moves'} ${from} to ${to}, and the other screen shows it`, async () => {
      const piece = /— (\w+)/.exec((await texts(mover, square(from)))[0])?.[1];
      if (byKeys) {
        // Twice picks a piece up, once puts it down. The map may be dealt again between looking and playing. A player
        // then looks again, and so does this; the answer says how often (`again`).
        const play = async (at, twice, landed, before = () => {}) => {
          for (let tries = 1; ; tries += 1) {
            await before();
            const notes = await keys(at);
            await piano.notes(twice ? [...press(notes), ...press(notes, HOLD + 150)] : press(notes));
            if (await until(landed, { within: 4_000, every: 250 }).catch(() => false)) return;
            if (tries === 3) throw new Error(`${notes.join('+')} was played three times for ${at}, and nothing happened`);
            again.push(`${at} (${notes.join('+')})`);
          }
        };
        const held = async () => (await texts(piano, '.chess-board__square--held')).some(name => name.startsWith(from));
        const landed = async () => (await texts(piano, square(to))).some(name => name.includes(piece));
        await play(from, true, held);
        await play(to, false, landed, async () => { if (!await held()) await play(from, true, held); });
      } else {
        await tablet.touch({ css: square(from) });
        await tablet.touch({ css: square(to) });
      }
      for (const on of [mover, other]) { await stands(on, to, piece); await stands(on, from, null); }
    });
  }
  await picture('board');
  if (again.length) await step(`played again: ${again.join(', ')}`, () => {});
  await step('the piano leaves, and the tablet is told', async () => {
    await leave();
    await piano.sees('Flashcards');
    await tablet.touch('Done', { within: 20_000 });
  });
};
