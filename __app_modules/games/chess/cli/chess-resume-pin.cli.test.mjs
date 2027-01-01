// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseArgs, run } from './chess-resume-pin.cli.mjs';
import { selectResumable } from '../portable/resumeSlot.mjs';
import incident from '../portable/__fixtures__/incident-74ply.json' with { type: 'json' };

const NOW = new Date('2026-10-09T15:00:00Z');
let data;
const put = (rel, value) => {
  const file = path.join(data, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify(value));
};
const tree = (root) => fs.readdirSync(root, { recursive: true }).sort();
const night = { ...incident, user_id: 'kid' };
const mv = (ply, from, to) => ({ ply, san: `${from}${to}`, from, to, undone: false });
const morning = {
  game_id: 'chess-morning', user_id: 'kid', started_at: '2026-10-09T13:00:00.000Z', ended_at: '2026-10-09T13:20:00.000Z',
  completed: false, ended_by: 'left', initial_fen: incident.initial_fen, moves: [mv(1, 'd2', 'd4')], move_count: 1,
};

beforeEach(() => {
  data = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-pin-'));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(data, { recursive: true, force: true });
});

describe('chess-resume-pin', () => {
  beforeEach(() => {
    put('household/gaming/log/chess/2026-10-08/night.yml', night);
    put('household/gaming/log/chess/2026-10-09/morning.yml', morning);
  });
  it('parses arguments', () => {
    expect(parseArgs(['--user', 'kid', '--game', 'g', '--write', '--data', '/d'])).toMatchObject({ user: 'kid', game: 'g', write: true, data: '/d' });
    expect(() => parseArgs(['--user'])).toThrow(/requires a value/);
  });

  it('dry run touches nothing', () => {
    const before = tree(data);
    const result = run({ user: 'kid', game: night.game_id, data, write: false }, { now: NOW, log() {} });
    expect(result.wrote).toBe(false);
    expect(tree(data)).toEqual(before);
  });

  it('pins last night over this morning, files the morning game as superseded, deletes nothing', () => {
    run({ user: 'kid', game: night.game_id, data, write: true }, { now: NOW, log() {} });
    const slot = YAML.parse(fs.readFileSync(path.join(data, 'users/kid/apps/chess/resume.yml'), 'utf8'));
    expect(slot.pinned).toBe(night.game_id);
    expect(slot.games['chess-morning'].state).toBe('superseded');
    const pick = selectResumable(slot, { now: NOW, maxDays: 3 });
    expect(pick).toMatchObject({ gameId: night.game_id, pinned: true });
    expect(pick.record.final_fen).toBe(incident.final_fen);
    // archive untouched
    expect(fs.existsSync(path.join(data, 'household/gaming/log/chess/2026-10-09/morning.yml'))).toBe(true);
  });

  it('is idempotent', () => {
    run({ user: 'kid', game: night.game_id, data, write: true }, { now: NOW, log() {} });
    const first = fs.readFileSync(path.join(data, 'users/kid/apps/chess/resume.yml'), 'utf8');
    run({ user: 'kid', game: night.game_id, data, write: true }, { now: NOW, log() {} });
    expect(fs.readFileSync(path.join(data, 'users/kid/apps/chess/resume.yml'), 'utf8')).toBe(first);
  });

  it('refuses an unknown game, another player\'s game, and a finished game', () => {
    expect(() => run({ user: 'kid', game: 'nope', data, write: true }, { log() {} })).toThrow(/No archived game/);
    expect(() => run({ user: 'other', game: night.game_id, data, write: true }, { log() {} })).toThrow(/No archived game/);
    put('household/gaming/log/chess/2026-10-08/done.yml', { ...night, game_id: 'done', completed: true, ended_by: 'game_over', result: 'win' });
    expect(() => run({ user: 'kid', game: 'done', data, write: true }, { log() {} })).toThrow(/finished/);
  });

  it('rejects an unsafe user or game id', () => {
    expect(() => run({ user: '../x', game: 'g', data }, { log() {} })).toThrow(/--user/);
    expect(() => run({ user: 'kid', game: 'a/b', data }, { log() {} })).toThrow(/--game/);
  });
});

describe('pinning into an existing slot', () => {
  const game = 'sample-game';
  const copy = { ...morning, game_id: game, started_at: '2026-10-09T12:00:00Z' };
  const other = { ...morning, game_id: 'other' };
  const entry = record => ({ state: 'open', updated_at: record.ended_at, record });
  const stored = { version: 1, pinned: null, games: { [game]: entry(copy), other: entry(other) } };
  const slot = 'users/kid/apps/chess/resume.yml';
  const archive = 'household/gaming/log/chess/2026-10-09/';
  const primary = () => path.join(data, slot);
  const options = () => ({ user: 'kid', game, data, write: true });
  const quiet = { now: NOW, log() {} };
  beforeEach(() => {
    put(archive + 'sample.yml', copy);
    put(slot, stored);
  });

  it('pins an algebraic archive into a slot containing both supported move formats', () => {
    const algebraic = { ...copy, moves: ['e4', 'e5'] };
    put(archive + 'sample.yml', algebraic);
    put(slot, { games: { [game]: entry({ ...copy, moves: ['e4'] }), other: entry(other) } });
    run(options(), quiet);
    const saved = YAML.parse(fs.readFileSync(primary(), 'utf8'));
    expect(saved.games[game].record.moves).toEqual(['e4', 'e5']);
    expect(saved.games.other.record.moves).toEqual(other.moves);
    expect(selectResumable(saved, { now: NOW }).gameId).toBe(game);
  });

  it('pins a legacy slot while retaining other games, extensions and file access', () => {
    put(slot, { extra: 'kept', games: {
      [game]: { ...entry({ ...copy, note: 'keep' }), state: 'superseded', superseded_by: 'other', revision: 4 },
      other: { ...entry(other), note: 'also kept' },
    } });
    fs.chmodSync(primary(), 0o640);
    const { uid, gid } = fs.statSync(primary());
    const result = run(options(), quiet);
    const saved = YAML.parse(fs.readFileSync(primary(), 'utf8'));
    expect(result).toMatchObject({ wrote: true, slot: saved });
    expect(saved).toMatchObject({ version: 1, extra: 'kept', pinned: game, games: {
      [game]: { revision: 4, state: 'open', record: { note: 'keep' } },
      other: { note: 'also kept', state: 'superseded' },
    } });
    expect(saved.games[game]).not.toHaveProperty('superseded_by');
    expect(fs.statSync(primary())).toMatchObject({ uid, gid });
    expect(fs.statSync(primary()).mode & 0o777).toBe(0o640);
  });

  it('refuses a damaged or unsupported slot without changing the original bytes', () => {
    for (const raw of ['', 'null', 'false', '[]', 'private: [', '{}', 'games: []',
      { ...stored, version: 2 }, { ...stored, pinned: 'missing' }, { games: { other: null } },
      { games: { other: { ...entry(other), state: 'unknown' } } },
      { games: { other: entry({ ...other, user_id: 'elsewhere' }) } },
      { games: { other: entry(copy) } }, { games: { other: entry({ ...other, moves: [false] }) } }]) {
      const bytes = typeof raw === 'string' ? raw : YAML.stringify(raw);
      fs.writeFileSync(primary(), bytes);
      expect(() => run(options(), quiet)).toThrow(/slot/i);
      expect(fs.readFileSync(primary(), 'utf8')).toBe(bytes);
    }
  });

  it('does not shadow another extension or replace a live or dangling link', () => {
    const alternate = primary().replace(/\.yml$/, '.yaml');
    const before = fs.readFileSync(primary());
    fs.writeFileSync(alternate, before);
    expect(() => run(options(), quiet)).toThrow();
    fs.unlinkSync(primary());
    expect(() => run(options(), quiet)).toThrow();
    expect(fs.existsSync(primary())).toBe(false);
    expect(fs.readFileSync(alternate)).toEqual(before);
    const target = primary() + '.original';
    fs.renameSync(alternate, target);
    fs.symlinkSync(target, primary());
    expect(() => run(options(), quiet)).toThrow();
    expect(fs.readFileSync(target)).toEqual(before);
    fs.unlinkSync(target);
    expect(() => run(options(), quiet)).toThrow();
    expect(fs.readlinkSync(primary())).toBe(target);
    expect(fs.existsSync(target)).toBe(false);
  });

  it('does not publish through a linked slot directory', () => {
    const dir = path.dirname(primary());
    const target = dir + '-original';
    fs.renameSync(dir, target);
    fs.symlinkSync(target, dir, 'dir');
    const before = fs.readFileSync(primary());
    expect(() => run(options(), quiet)).toThrow(/slot/i);
    expect(fs.readFileSync(primary())).toEqual(before);
  });

  it('refuses finished evidence in the slot, another archive copy or a resumed continuation', () => {
    const finished = { ...copy, completed: true, ended_by: 'game_over' };
    put(slot, { games: { [game]: { ...entry(finished), state: 'finished' } } });
    expect(() => run(options(), quiet)).toThrow(/finished/);
    put(slot, stored);
    const before = fs.readFileSync(primary());
    put(archive + 'z-finished.yml', finished);
    expect(() => run(options(), quiet)).toThrow(/finished/);
    fs.unlinkSync(path.join(data, archive + 'z-finished.yml'));
    put(archive + 'continuation.yaml', { ...finished, game_id: 'resumed', resumed_from: [game] });
    expect(() => run(options(), quiet)).toThrow(/finished/);
    expect(fs.readFileSync(primary())).toEqual(before);
  });

  it('refuses to roll a newer slot back to a stale archive copy', () => {
    put(slot, { games: { [game]: entry({ ...copy, moves: [...copy.moves, mv(2, 'd7', 'd5')] }) } });
    const before = fs.readFileSync(primary());
    expect(() => run(options(), quiet)).toThrow(/newer/i);
    expect(fs.readFileSync(primary())).toEqual(before);
  });

  it('does not substitute malformed moves for a playable board', () => {
    const before = fs.readFileSync(primary());
    put(archive + 'sample.yml', { ...copy, moves: [{ ply: 1 }] });
    expect(() => run(options(), quiet)).toThrow(/archive/i);
    expect(fs.readFileSync(primary())).toEqual(before);
  });

  it('stops on unreadable archive evidence rather than skipping a possible finished copy', () => {
    const before = fs.readFileSync(primary());
    const extra = path.join(data, archive + 'z-copy.yml');
    fs.writeFileSync(extra, 'private: [');
    expect(() => run(options(), quiet)).toThrow(/archive/i);
    expect(fs.readFileSync(primary())).toEqual(before);
    fs.unlinkSync(extra);
    fs.symlinkSync('missing', extra);
    expect(() => run(options(), quiet)).toThrow();
    expect(fs.readFileSync(primary())).toEqual(before);
  });

  it('leaves an intervening server save intact and cleans up the staged file', () => {
    const newer = YAML.stringify({ ...stored, extension: 'concurrent save' });
    const flush = fs.fsyncSync;
    vi.spyOn(fs, 'fsyncSync').mockImplementationOnce(fd => {
      flush(fd);
      fs.writeFileSync(primary(), newer);
    });
    expect(() => run(options(), quiet)).toThrow(/changed/i);
    expect(fs.readFileSync(primary(), 'utf8')).toBe(newer);
    expect(fs.readdirSync(path.dirname(primary()))).toEqual(['resume.yml']);
  });

  it('keeps the original intact after a partial write or a failed permission change', () => {
    const before = fs.readFileSync(primary());
    const write = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementationOnce(fd => {
      write(fd, 'truncated');
      throw new Error('interrupted');
    });
    expect(() => run(options(), quiet)).toThrow('interrupted');
    expect(fs.readFileSync(primary())).toEqual(before);
    vi.spyOn(fs, 'fchmodSync').mockImplementationOnce(() => { throw new Error('denied'); });
    expect(() => run(options(), quiet)).toThrow('denied');
    expect(fs.readFileSync(primary())).toEqual(before);
    expect(fs.readdirSync(path.dirname(primary()))).toEqual(['resume.yml']);
  });

  it('does not announce a pin before the atomic replacement succeeds', () => {
    const log = vi.fn();
    const before = fs.readFileSync(primary());
    vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw Object.assign(new Error('full'), { code: 'ENOSPC' }); });
    expect(() => run(options(), { now: NOW, log })).toThrow();
    expect(log).not.toHaveBeenCalled();
    expect(fs.readFileSync(primary())).toEqual(before);
    expect(fs.readdirSync(path.dirname(primary()))).toEqual(['resume.yml']);
    expect(run(options(), { now: NOW, log }).wrote).toBe(true);
    expect(log).toHaveBeenCalled();
  });
});
