// Where a deliberate ▶ goes, and what it is called. ONE rule, used by every
// surface that offers a play (search rows, home tiles, browse rows, detail):
//
//   1. something is aimed (the header destination)   → there; ASK while that
//      device is not among the devices read (still read, failed, or gone),
//      and when it cannot take this kind of thing
//   2. this browser last played this kind of thing on a screen that can still
//      take it and that is not another app's screen (fleet/appScreens.js)
//                                                    → that screen ("learned")
//   3. a film or episode nobody has chosen a screen for yet → ASK: the ▶
//      reads "Play on…" and opens the screen list (This device included).
//      One tap the first time; the choice is learned. A video never plays
//      here by default — that default was the original complaint.
//      A game asks as well, and is never opened here: only a screen that says it
//      runs games takes one, and whose game it is is asked before it goes.
//   4. otherwise (music, unknown kinds)              → this device
//
// The ▶ always says which, by name, so a play is never a surprise: learning
// only changes what the one-tap button offers, never what a tap on a row does
// (a tap only ever opens the item).
import { findPlace } from '../fleet/findDevice.js';
import { deviceKind } from "../cast/castCopy.js";
import { deviceName } from "../fleet/deviceDisplay.js";
import { isAppScreen } from "../fleet/appScreens.js";
import { takesGame } from "../cast/gameTargets.js";
import { screenIdFor } from "../house/houseApi.js";

/**
 * What `device` says it takes, or null when it has said nothing.
 * @param {Map<string, object>|undefined} screens - the household's screen list by id (fleet `registry.byId`)
 */
export const deviceWords = (device, screens) => screens?.get?.(screenIdFor(device?.id))?.capabilities ?? null;

// It shows pages and says nothing about playing: no transport, and nothing it loads but a display.
const onlyShowsPages = (words) => words?.reading?.length > 0
  && !words.transport?.length && !(words.load ?? []).some((word) => word !== 'display');

// It says that it puts a picture on a screen of its own.
const saysPicture = (words) => words?.load?.includes('display') === true;

/**
 * Can `device` play a `kind` item? A speaker plays sound only; a screen that
 * takes no content (listed for the house view only, e.g. a gym display whose
 * page has no receiver) takes nothing; browsers and content screens take all.
 * `kind` null means unknown: allow every device that takes content at all.
 * `words` is what the device says it takes (`deviceWords`): one that only shows
 * pages plays nothing; one that has said nothing is offered. Its own word outweighs the type it was set up as: a
 * speaker that says it shows a picture takes video. One removed from the household takes nothing.
 * A game goes only to a device that says it runs games, of `system` when that is known.
 */
export function canPlayOn(device, kind, words = null, system = null) {
  if (!device?.id || device.removed) return false;
  if (kind === 'game') return takesGame(words, system);
  if (kind !== 'document' && onlyShowsPages(words)) return false;
  if (device.type === 'browser' || String(device.id).startsWith('browser:')) return true;
  // A speaker plays sound only; so does the phone app (its native player is audio).
  const k = deviceKind(device);
  if (k === 'speaker' || k === 'phone') {
    if (kind === 'document') return words?.reading?.length > 0;
    return kind !== 'video' || saysPicture(words);
  }
  // Listed for the house view only (`fleet: true`) with no way to receive
  // content: a send there is acknowledged by nobody and fails 90 s later.
  if (device.fleet === true && !device.content_control) return false;
  return true;
}

/**
 * Does `device` play sound only (a speaker, headphones, the phone app)? The
 * Play on picker lists these in their own section, apart from the screens.
 * One that says it shows a picture (`words`) is a screen.
 * This is not "can it play": `canPlayOn` stays that rule.
 */
export function isAudioOnlyDevice(device, words = null) {
  if (!device?.id || saysPicture(words)) return false;
  if (device.type === 'browser' || String(device.id).startsWith('browser:')) return false;
  const k = deviceKind(device);
  return k === 'speaker' || k === 'phone';
}

/**
 * Does `device` show pages? One that says what it takes and does not name reading does not. One that says nothing is
 * offered, unless it is a browser: most are a tab of this app, which shows no documents, so a browser has to say so.
 * @param {Map<string, object>|undefined} screens - the household's screen list by id (fleet `registry.byId`)
 */
export function readsDocuments(device, screens) {
  const words = deviceWords(device, screens);
  if (!words) return !(device.type === 'browser' || String(device.id).startsWith('browser:'));
  return words.reading?.length > 0;
}

/** A phone or tablet in the hand is read on; its owner's computer is not where they are. */
const isComputer = () => !!window.matchMedia?.('(hover: hover) and (pointer: fine)')?.matches;

/** This person's own computer, when they are at one: the device, or null. */
export function ownComputer(devices, person) {
  if (!person || !isComputer()) return null;
  const mine = (devices ?? []).filter((device) => device.type === 'browser' && device.owner === person);
  return mine.length === 1 ? mine[0] : null;
}

/**
 * Something is aimed at that cannot be named now: every verb asks, an addition to a queue too, which
 * otherwise stays here when nothing was chosen.
 */
export const AIM_UNKNOWN = Object.freeze({ targetIds: Object.freeze([]), source: 'ask', aimUnknown: true, devices: Object.freeze([]) });

const ASK = Object.freeze({ targetIds: Object.freeze([]), source: 'ask', devices: Object.freeze([]) });

/**
 * Resolve the destination for a play of `kind`.
 * @param {{ aimIds: string[], here?: boolean, learnedIds: string[]|null, devices: object[], localId: string|null, kind: string|null, system?: string|null, screens?: Map<string, object> }} input
 *   `system`: a game's, when known
 * @returns {{ targetIds: string[], source: 'aim'|'learned'|'here'|'ask', aimUnknown?: boolean, unable?: object[], devices: object[] }}
 *   `unable`: the aimed devices that cannot take it, which is why it asks
 */
export function resolvePlayDestination({ aimIds = [], here = false, learnedIds = null, devices = [], localId = null, kind = null, system = null, screens }) {
  const takes = (device) => canPlayOn(device, kind, deviceWords(device, screens), system);
  if (aimIds.length > 0) {
    const aimed = aimIds.map(id => findPlace(devices, id));
    // The devices are still read, could not be, or came without this one: nothing is sent to a device nobody can name.
    if (!aimed.every(Boolean)) return AIM_UNKNOWN;
    const unable = aimed.filter(device => !takes(device));
    if (unable.length > 0) return { ...ASK, unable };
    // A game opens on one screen.
    if (kind === 'game' && aimed.length > 1) return ASK;
    return { targetIds: aimIds, source: 'aim', devices: aimed };
  }
  // This device chosen on purpose (the search box's destination chip): here,
  // over anything learned, without asking.
  if (here) return kind === 'game' ? ASK : { targetIds: [], source: 'here', devices: [] };
  // Chosen "this device" (or this browser's own id) is here, on purpose.
  if (Array.isArray(learnedIds) && learnedIds.filter(id => id !== localId).length === 0) {
    return kind === 'game' ? ASK : { targetIds: [], source: 'here', devices: [] };
  }
  const learned = (learnedIds ?? []).filter(id => id !== localId);
  if (learned.length > 0) {
    const found = learned.map(id => findPlace(devices, id));
    // Every learned screen must still exist and be able to take this kind of
    // thing; a half-valid set is not what the person chose, so fall back whole.
    // Another app's screen (a piano or Fitness kiosk) is never where a play
    // lands by habit: it is only ever picked.
    if (found.every(device => device && takes(device) && !isAppScreen(device))) {
      return { targetIds: learned, source: 'learned', devices: found };
    }
  }
  if (kind === 'video' || kind === 'game') return ASK;
  return { targetIds: [], source: 'here', devices: [] };
}

const UNABLE = { video: 'show video', audio: 'play sound', document: 'show pages', game: 'run this game' };

/** Why the chosen device is passed over for a `kind` item ("Kitchen Speaker can’t show video"), or null. */
export function unableWords(destination, kind) {
  if (!destination?.unable?.length) return null;
  return `${destination.unable.map(device => deviceName(device)).join(' and ')} can’t ${UNABLE[kind] ?? 'play this'}`;
}

/**
 * The words on the ▶: `short` for a row button ("Office Screen", "Play"),
 * `sentence` for its accessible name and the detail page ("Play on Office
 * Screen", "Play here").
 */
export function destinationLabels(destination, { verb = 'Play' } = {}) {
  if (destination?.source === 'ask') return { short: `${verb} on…`, sentence: `${verb} on…` };
  if (!destination || destination.targetIds.length === 0) {
    return { short: verb, sentence: `${verb} here` };
  }
  const names = destination.devices.map(device => deviceName(device));
  const joined = names.length <= 2 ? names.join(' and ') : `${names[0]} and ${names.length - 1} more`;
  return { short: joined, sentence: `${verb} on ${joined}` };
}
