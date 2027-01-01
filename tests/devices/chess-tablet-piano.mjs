/**
 * Two players, two screens: one plays chess on the children's tablet by touch, the other at the piano by chord.
 *
 *   dscli device test tests/devices/chess-tablet-piano.mjs --allow-write \
 *     --set piano=PIANO_DEVICE,host=MEMBER_AT_THE_PIANO,guest=MEMBER_ON_THE_TABLET
 *
 * It asks for a game as the household would, so what forbids one there forbids it here: school first, the curfew, game
 * time, the exercise before a match. It plays the opening and then leaves. A game that is left has no result, so no
 * board-game day is recorded; the minutes on the tablet do come off that member's game time.
 */
import { buildRimMap, chordMidiNotes, chordSymbolForSquare } from '../../__app_modules/learning/piano/cli/piano-chess.cli.mjs';

export const devices = ({ tablet = 'tablet', piano = 'piano' }) => [tablet, piano];

/** From, to: the piano has White, the tablet Black. */
const MOVES = [['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3'], ['b8', 'c6'], ['f1', 'c4'], ['g8', 'f6']];
const HOLD = 450;
const press = (notes, at = 0) => notes.map(note => ({ note, ms: HOLD, velocity: 90, ...(at && { at }) }));

export default async ({ screen, step, picture, until, after, settings }) => {
  const { tablet: tabletId = 'tablet', piano: pianoId = 'piano', host, guest } = settings;
  if (!host || !guest) throw new Error('Say who plays: --set host=…,guest=…');
  const tablet = screen(tabletId), piano = screen(pianoId);
  const square = at => `.chess-board__square[data-square="${at}"]`;
  const texts = async (on, css) => (await on.page(css)).has;
  const stands = (on, at, piece) => until(async () => (await texts(on, square(at))).some(name => name.startsWith(at) && (piece ? name.includes(piece) : !name.includes('—'))),
    { within: 15_000, what: `${piece ?? 'nothing'} on ${at} of ${on.id}` });

  // Back to the very page it was on: the address may carry the device's name.
  const home = (await piano.page()).path;
  await step('the piano offers a game to a friend', async () => {
    after(() => piano.open(home));
    await piano.open(`/piano/games/chess-live?user=${encodeURIComponent(host)}`);
    await piano.sees('Waiting for a friend', { within: 30_000 });
  });
  await step('the tablet shows the offer, and a finger on Join takes it', async () => {
    after(() => tablet.key('back'));
    await tablet.open(`/tablet/kid/${encodeURIComponent(guest)}`);
    await tablet.touch('Join', { within: 30_000 });
  });
  await step('both screens show the board', () => Promise.all([tablet, piano].map(on => stands(on, 'e2', 'wP'))));

  for (const [ply, [from, to]] of MOVES.entries()) {
    const white = ply % 2 === 0, mover = white ? piano : tablet, other = white ? tablet : piano;
    await step(`${white ? 'the piano plays' : 'the tablet moves'} ${from} to ${to}, and the other screen shows it`, async () => {
      const [held] = await texts(mover, square(from));
      const piece = /— (\w+)/.exec(held)?.[1];
      if (white) {
        const rim = buildRimMap({ fileLabelsLeftToRight: await texts(piano, '.chess-board__file-axis .chess-board__axis-label'),
          rankLabelsTopToBottom: await texts(piano, '.chess-board__rank-axis .chess-board__axis-label') });
        const pick = chordMidiNotes(chordSymbolForSquare(from, rim));
        // Twice picks a piece up. The square it may go to then says its own chord.
        await piano.notes([...press(pick), ...press(pick, HOLD + 150)]);
        await piano.shows('.chess-board__square--held', { within: 6_000, every: 200 });
        const [badge] = await texts(piano, `${square(to)} .chess-board__badge`);
        await piano.notes(press(chordMidiNotes(badge ?? chordSymbolForSquare(to, rim))));
      } else {
        await tablet.touch({ css: square(from) });
        await tablet.touch({ css: square(to) });
      }
      for (const on of [mover, other]) { await stands(on, to, piece); await stands(on, from, null); }
    });
  }
  await picture('board');
  await step('the piano leaves, and the tablet is told', async () => {
    await piano.open(home);
    await tablet.shows('.chess-partner__go', { within: 20_000 }).catch(() => tablet.gone('Your move', { within: 5_000 }));
  });
};
