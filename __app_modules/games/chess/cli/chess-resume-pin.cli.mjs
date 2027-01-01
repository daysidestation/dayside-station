#!/usr/bin/env node
/**
 * Make one archived chess game the one a player's next launch resumes.
 *
 * Built for 2026-10-09, when a child one or two moves from mate left a game and
 * the tablet's six-hour idle rule threw the only live copy away. The game was
 * in the household archive the whole time; this puts it back in the server's
 * resume slot (the same file the app keeps, `users/<id>/apps/chess/resume.yml`)
 * as a PIN, which outranks any newer game. Games that began after it and were
 * left unfinished are filed in the slot as superseded — kept, never deleted.
 *
 * Goes through the shared slot rules (`resumeSlot.mjs`), the same code the
 * server runs, so the file is always one the app understands. Dry run by
 * default. Run it where the data tree is writable as the app's owner (inside
 * the container).
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import YAML from 'yaml';
import { fileURLToPath } from 'node:url';
import { createGame, describeGame, INITIAL_FEN, playMove } from '../../../../__capabilities/gaming/portable/rulesets/chess/index.mjs';
import { CHESS_ARCHIVE_DIR } from '../portable/archivePaths.mjs';
import {
  STATE, emptySlot, gameIdsOf, isSupportedArchiveRecord, isSupportedResumeSlot, pinGame, playedMoves, stateForRecord, stepsOf,
} from '../portable/resumeSlot.mjs';

const USAGE = `Pin an archived chess game as a player's resumable game.

  node tools/cli/chess-resume-pin.cli.mjs --user <id> --game <game_id> [--data <data dir>] [--write]

  --user <id>     The player (a users/<id> profile)
  --game <id>     The archived game_id to resume (e.g. chess-1791514906380)
  --data <dir>    The data directory (default: $DAYSIDE_BASE_PATH/data, or /usr/src/app/data in the container)
  --write         Apply while the player's server saves are paused. Otherwise dry run only.
  -h, --help      Show this help
`;

export function parseArgs(argv) {
  const options = { user: null, game: null, data: null, write: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--user' || token === '--game' || token === '--data') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${token} requires a value`);
      options[token.slice(2)] = value;
      i += 1;
    } else if (token === '--write') options.write = true;
    else if (token === '--help' || token === '-h') options.help = true;
    else throw new Error(`Unknown argument: ${token}`);
  }
  if (!options.data) {
    if (fs.existsSync('/.dockerenv')) options.data = '/usr/src/app/data';
    else if (process.env.DAYSIDE_BASE_PATH) options.data = path.join(process.env.DAYSIDE_BASE_PATH, 'data');
  }
  return options;
}

const SAFE = /^[A-Za-z0-9_-]+$/;
const inspect = file => fs.lstatSync(file, { throwIfNoEntry: false });
const mapping = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;

function parseDocument(bytes, label) {
  try {
    const document = YAML.parseDocument(bytes.toString('utf8'));
    if (!document.errors.length && !document.warnings.length) {
      const value = document.toJS();
      if (mapping(value)) return value;
    }
  } catch { /* Parser errors can contain player data. */ }
  throw new Error(`Cannot read the chess ${label}. Check access or restore a verified copy.`);
}

/** Every archived record for this player, newest file last. */
function archivedGamesFor(dataDir, user) {
  const root = path.join(dataDir, 'household', ...CHESS_ARCHIVE_DIR.split('/'));
  const found = [];
  const directory = inspect(root);
  if (!directory) return found;
  if (!directory.isDirectory()) throw new Error('Check the chess archive directory');
  for (const day of fs.readdirSync(root).sort()) {
    const dayDir = path.join(root, day);
    const dayInfo = fs.lstatSync(dayDir);
    if (dayInfo.isSymbolicLink()) throw new Error('Check the linked chess archive directory');
    if (!dayInfo.isDirectory()) continue;
    for (const name of fs.readdirSync(dayDir).sort()) {
      if (name.startsWith('.') || !/\.ya?ml$/.test(name)) continue;
      const file = path.join(dayDir, name);
      if (!fs.lstatSync(file).isFile()) throw new Error('Check the chess archive file');
      // A skipped copy could be the only proof the game finished.
      const record = parseDocument(fs.readFileSync(file), 'archive');
      if (record.user_id !== user || !record.game_id) continue;
      if (!isSupportedArchiveRecord(record)) throw new Error('Unsupported chess archive record. Check the game history.');
      found.push(record);
    }
  }
  return found;
}

function snapshot(file) {
  // The server uses the exact .yml path. Do not create a shadow document.
  if (inspect(path.dirname(file))?.isSymbolicLink()) throw new Error('Resolve the linked chess resume slot directory before pinning');
  const stat = inspect(file);
  if (inspect(file.replace(/\.yml$/, '.yaml')) || (stat && !stat.isFile())) {
    throw new Error('Resolve linked or conflicting chess resume slot files before pinning');
  }
  return { stat, bytes: stat ? fs.readFileSync(file) : null };
}

function readSlot(bytes, user) {
  if (bytes === null) return emptySlot();
  const slot = parseDocument(bytes, 'resume slot');
  if (!isSupportedResumeSlot(slot, user)) {
    throw new Error('Unsupported chess resume slot. Restore a verified copy before pinning.');
  }
  return slot;
}

// The archive can hold SAN strings, but Piano Chess rebuilds a session from
// squares and reads the promotion piece from SAN. Check only the pin target.
function requirePlayableTarget(record) {
  let game = createGame({ fen: record.initial_fen || INITIAL_FEN });
  for (const { from, to, san } of playedMoves(record)) {
    const promotion = /=([QRBNqrbn])/.exec(san || '')?.[1]?.toLowerCase();
    const step = game && playMove(game, { from, to, promotion });
    if (!step || step.error) throw new Error('Cannot replay this chess archive. Check the starting position and move squares.');
    game = step.game;
    if (describeGame(game)?.game_over) throw new Error('The archived game is finished and cannot resume.');
  }
}

function replaceSlot(file, original, slot) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const owner = original.stat ?? fs.statSync(dir);
  const temporary = file + '.tmp-' + randomUUID();
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, YAML.stringify(slot));
      const staged = fs.fstatSync(fd);
      if (staged.uid !== owner.uid || staged.gid !== owner.gid) fs.fchownSync(fd, owner.uid, owner.gid);
      if (original.stat) fs.fchmodSync(fd, original.stat.mode & 0o777);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    // The server's per-player queue cannot serialize a separate CLI process.
    const current = snapshot(file);
    if (['dev', 'ino', 'uid', 'gid', 'mode'].some(key => original.stat?.[key] !== current.stat?.[key])
        || (original.bytes && !original.bytes.equals(current.bytes))) {
      throw new Error('The chess resume slot changed. Pause server saves and review it again.');
    }
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

export function run(options, { now = new Date(), log = console.log } = {}) {
  const { user, game, data, write } = options;
  if (!user || !SAFE.test(user)) throw new Error('--user is required (letters, digits, - and _ only)');
  if (!game || !SAFE.test(game)) throw new Error('--game is required (letters, digits, - and _ only)');
  if (!data) throw new Error('No data directory: pass --data');

  const archived = archivedGamesFor(data, user);
  const copies = archived.filter((record) => record.game_id === game);
  if (!copies.length) throw new Error(`No archived game ${game} for ${user}`);

  const slotFile = path.join(data, 'users', user, 'apps', 'chess', 'resume.yml');
  const original = snapshot(slotFile);
  const before = readSlot(original.bytes, user);
  const prior = Object.hasOwn(before.games, game) ? before.games[game] : null;
  // A resumed game can finish under a different ID. Check all the evidence
  // before choosing an archive copy, including an older, shorter finish.
  const ids = new Set([...copies, prior?.record].flatMap(gameIdsOf));
  const finished = (record, state) => (state === STATE.FINISHED || stateForRecord(record) === STATE.FINISHED)
    && gameIdsOf(record).some(id => ids.has(id));
  if (archived.some(record => finished(record)) || Object.values(before.games).some(entry => finished(entry.record, entry.state))) {
    throw new Error(`Game ${game} is finished; a finished game never resumes`);
  }
  const record = copies.sort((a, b) => stepsOf(b) - stepsOf(a) || playedMoves(b).length - playedMoves(a).length
    || (Date.parse(b.ended_at) || 0) - (Date.parse(a.ended_at) || 0))[0];
  if (prior && stepsOf(prior.record) > stepsOf(record)) throw new Error('A newer game is in the slot. Reconcile it before pinning.');
  requirePlayableTarget({ ...prior?.record, ...record });
  const startedAt = Date.parse(record.started_at) || 0;
  const newer = archived.filter((other) => other.game_id !== game
    && !other.completed && other.ended_by !== 'restarted' && other.ended_by !== 'resigned' && other.ended_by !== 'game_over'
    && (Date.parse(other.started_at) || 0) > startedAt && playedMoves(other).length > 0);
  const { slot: pinned, superseded } = pinGame(before, record, now, newer);
  const slot = { ...before, ...pinned };
  if (prior) {
    const next = pinned.games[game];
    slot.games[game] = { ...prior, ...next, record: { ...prior.record, ...next.record } };
    delete slot.games[game].superseded_by;
  }

  if (write) replaceSlot(slotFile, original, slot);
  log(`${write ? 'PIN' : 'DRY RUN — would pin'} ${game} for ${user}: ${playedMoves(record).length} plies, final ${record.final_fen}`);
  log(`  superseded (kept, not deleted): ${superseded.length ? superseded.join(', ') : 'none'}`);
  log(`  slot: ${slotFile}`);
  return { wrote: Boolean(write), slot, superseded };
}

if (process.argv[1] && (fileURLToPath(import.meta.url) === path.resolve(process.argv[1]) || fileURLToPath(new URL('../../../../tools/cli/chess-resume-pin.cli.mjs', import.meta.url)) === path.resolve(process.argv[1]))) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) console.log(USAGE);
    else run(options);
  } catch (error) {
    console.error(`${error.message}\n\n${USAGE}`);
    process.exit(1);
  }
}
