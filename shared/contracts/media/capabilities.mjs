/**
 * Receiver capabilities: what a command handler says it takes, so a sender draws and sends only that.
 *
 * A receiver's presence frame (`command-handler-presence:<id>`) may carry
 * `capabilities: { transport, queue, config, input, load, reading, games }`, seven lists of words:
 *   transport  the `action`s of a transport command   (play, pause, seekRel, ...)
 *   queue      the queue-EDIT `op`s                   (reorder, remove, jump, clear, item-action, undo)
 *   config     the `setting`s of a config command     (volume, fit, shuffle, ...)
 *   input      the `action`s of an input command      (navigate, select, escape, home)
 *   load       what puts content on the screen        (the queue ops play-now / play-next / add-up-next / add, and `display`)
 *   reading    the `action`s of a reading command     (turn, goTo, zoom, fit, pan, layout, close)
 *   games      the game systems it runs, `<system>:<runtime>` (gbc:web); no command is refused on this list
 * No capabilities (an older receiver, or none sent) means UNKNOWN: nothing is refused on its account.
 * Never an empty set: a frame whose lists are all empty is unknown too.
 */
import { LOAD_CONTENT_QUEUE_OPS } from './commands.mjs';

export const CAPABILITY_GROUPS = Object.freeze(['transport', 'queue', 'config', 'input', 'load', 'reading', 'games']);

/** How a device runs a game system: `web` in its page, `native` from a game file already on it, `download` from one it fetches. */
export const GAME_RUNTIMES = Object.freeze(['web', 'native', 'download']);

const MAX_WORDS = 64;
const MAX_WORD_LENGTH = 64;

/**
 * A presence frame's `capabilities` as the seven lists, or null when it said nothing usable.
 * @param {unknown} raw
 * @returns {{transport: string[], queue: string[], config: string[], input: string[], load: string[], reading: string[], games: string[]}|null}
 */
export function normalizeCapabilities(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  let any = false;
  for (const group of CAPABILITY_GROUPS) {
    const list = Array.isArray(raw[group]) ? raw[group] : [];
    const words = [];
    for (const word of list) {
      if (typeof word !== 'string' || word.length === 0 || word.length > MAX_WORD_LENGTH) continue;
      if (!words.includes(word) && words.length < MAX_WORDS) words.push(word);
    }
    out[group] = words;
    if (words.length) any = true;
  }
  return any ? out : null;
}

/**
 * The group and word a command envelope is advertised under; null for kinds a receiver does not list.
 * @param {{command?: string, params?: object}} envelope
 * @returns {{group: string, word: string}|null}
 */
export function capabilityOfCommand(envelope) {
  const params = envelope?.params || {};
  switch (envelope?.command) {
    case 'transport': return { group: 'transport', word: String(params.action) };
    case 'input': return { group: 'input', word: String(params.action) };
    case 'config': return { group: 'config', word: String(params.setting) };
    case 'reading': return { group: 'reading', word: String(params.action) };
    case 'display': return { group: 'load', word: 'display' };
    case 'queue': {
      const op = params.op ?? 'play-now';
      return { group: LOAD_CONTENT_QUEUE_OPS.includes(op) ? 'load' : 'queue', word: String(op) };
    }
    default: return null;
  }
}

/**
 * Whether a receiver that advertised `capabilities` takes this command. Unknown (null) takes everything.
 * @returns {{allowed: true}|{allowed: false, group: string, word: string}}
 */
export function commandAllowed(capabilities, envelope) {
  if (!capabilities) return { allowed: true };
  const needed = capabilityOfCommand(envelope);
  if (!needed) return { allowed: true };
  if (Array.isArray(capabilities[needed.group]) && capabilities[needed.group].includes(needed.word)) return { allowed: true };
  return { allowed: false, ...needed };
}

/**
 * How a device runs a game system, or null when it cannot or never said: unlike a command, a game is only
 * offered to a device that listed its system. The first word for a system wins.
 * @param {object|null} capabilities
 * @param {string} system
 * @returns {'web'|'native'|'download'|null}
 */
export function gameRuntime(capabilities, system) {
  const prefix = `${system}:`;
  if (!Array.isArray(capabilities?.games)) return null;
  const word = capabilities.games.find((w) => typeof w === 'string' && w.startsWith(prefix));
  const runtime = word?.slice(prefix.length);
  return GAME_RUNTIMES.includes(runtime) ? runtime : null;
}
