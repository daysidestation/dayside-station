// What one capture run measures. The runner counts on these to know how many
// results a whole run leaves behind.
import { PAGES } from './worstCaseHousehold.fixture.mjs';

export const VIEWPORTS = Object.freeze([
  { width: 1440, height: 900 },
  { width: 900, height: 800 },
  { width: 390, height: 844 },
  // The narrowest phone in use.
  { width: 360, height: 780 },
]);

/** Below this the page has its phone layout. */
export const PHONE_BELOW = 768;

/** Screenshots at these times after the page starts to load. */
export const SCREENSHOT_MARKS_MS = Object.freeze([150, 500, 1000, 2000, 4000, 8000, 16000]);

/** The top bar is measured at every width from `from` down to `to`. */
export const SWEEP = Object.freeze({ from: 1500, to: 340, step: 10 });

/**
 * The conditions a page is loaded under. The first two are the ones the done
 * rule names. `as-audited` repeats how the 2026-12-29 audit happened to be
 * taken; `screen-playing` has one screen playing a film. `signed-out-reversed`
 * loads the done-rule pages with the answers arriving in the opposite order
 * (`latencyFor` in the fixture), so a layout that only holds still under one
 * order is caught. `signed-in-reversed` does the same signed in, with a lesson
 * open on one screen: that is known only from the screen's activities, which
 * arrive after every screen's state. `long-names` plays the 90-character title
 * on one screen and has a device with a long name as the destination: the
 * header must still be one row, and no button or label on the page may pass
 * the right edge of its box or the window. `others-steer` has a film playing
 * that somebody else pauses, resumes and skips while the page is open, and a
 * second screen that starts and stops (`STEERED_AT`): what moves then is
 * moved by other people, not by loading.
 */
export const CONDITION_SETS = Object.freeze([
  { id: 'signed-out', signedIn: false, firstUseCard: false, playing: false, sweep: true },
  { id: 'signed-in', signedIn: true, firstUseCard: false, playing: false, sweep: true },
  { id: 'as-audited', signedIn: false, firstUseCard: true, playing: false, sweep: false },
  { id: 'screen-playing', signedIn: true, firstUseCard: false, playing: true, sweep: false },
  { id: 'others-steer', signedIn: true, firstUseCard: false, playing: true, steered: true, sweep: false, pages: ['devices', 'today', 'item', 'screen'] },
  { id: 'signed-out-reversed', signedIn: false, firstUseCard: false, playing: false, sweep: false, answerOrder: 'reversed', pages: ['devices', 'today', 'catalog'] },
  { id: 'signed-in-reversed', signedIn: true, firstUseCard: false, playing: false, inUse: true, sweep: false, answerOrder: 'reversed', pages: ['devices', 'today', 'catalog'] },
  { id: 'long-names', signedIn: true, firstUseCard: false, playing: true, longNames: true, sweep: true, pages: ['today', 'catalog', 'item'] },
]);

/** What other people do during an `others-steer` load: ms after the page starts to load, the device, and what. */
export const STEERED_AT = Object.freeze([
  [5000, 'den-tv', 'pause'], [7000, 'den-tv', 'play'], [9000, 'kitchen', 'start'],
  [11_000, 'den-tv', 'skipNext'], [12_500, 'den-tv', 'skipPrev'], [14_000, 'kitchen', 'stop'],
]);

/** The pages one condition set loads: all of them unless it names its own. */
export const pagesFor = (set) => PAGES.filter((page) => !set.pages || set.pages.includes(page.id));

/**
 * Loads that must fail. Each breaks one thing on purpose and checks that the
 * capture notices: a check that cannot fail proves nothing when it passes.
 */
export const CONTROLS = Object.freeze([
  { id: 'socket-closed', proves: 'the "lost touch" warning is seen when the house really goes away' },
  { id: 'bar-overflow', proves: 'a top-bar child pushed past its parent is measured as past it' },
]);

export const EXPECTED = Object.freeze({
  rows: CONDITION_SETS.reduce((count, set) => count + pagesFor(set).length, 0) * VIEWPORTS.length,
  sweeps: CONDITION_SETS.filter((set) => set.sweep).length,
  controls: CONTROLS.map((control) => control.id),
});
