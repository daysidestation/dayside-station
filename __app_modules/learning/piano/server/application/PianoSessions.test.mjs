// @vitest-environment node
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { YamlPianoSessionStore } from '../adapters/persistence/YamlPianoSessionStore.mjs';
import { PianoSessions } from './PianoSessions.mjs';

const id = '11111111-2222-4333-8444-555555555555';
const other = '66666666-2222-4333-8444-555555555555';
const input = { started: '2026-05-04T10:00:00.000Z', lastPlayed: '2026-05-04T10:12:30.000Z', notes: 900, instrument: 'Digital Keyboard' };
const span = { from: Date.parse('2026-05-04T00:00:00Z'), to: Date.parse('2026-05-04T23:59:59Z') };
let root;
let sessions;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'piano-sessions-'));
  sessions = new PianoSessions({ store: new YamlPianoSessionStore({ root }), clock: () => Date.parse('2026-06-01T00:00:00Z') });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('PianoSessions', () => {
  it('keeps one session however often it is sent, and belongs to nobody at first', () => {
    expect(sessions.record(id, input)).toEqual({ id, ...input, player: null });
    sessions.record(id, { ...input, notes: 950 });
    expect(sessions.store.between(span.from, span.to)).toEqual([{ id, ...input, notes: 950, player: null }]);
    expect(sessions.read({ username: 'player', ...span })).toEqual([]);
  });

  it('never takes a player from the recorder', () => {
    expect(sessions.record(id, { ...input, player: 'player' }).player).toBeNull();
  });

  it('is in the Lifelog of the person who says it was theirs, and stays so when sent again', () => {
    sessions.record(id, input);
    sessions.claim(id, 'player', true);
    sessions.record(id, input);
    expect(sessions.read({ username: 'player', ...span }).map(session => session.id)).toEqual([id]);
    expect(sessions.read({ username: 'other', ...span })).toEqual([]);
    expect(() => sessions.claim(id, 'other', true)).toThrow(expect.objectContaining({ status: 409 }));
    expect(() => sessions.claim(id, 'other', false)).toThrow(expect.objectContaining({ status: 409 }));
    expect(sessions.claim(id, 'player', false).player).toBeNull();
    expect(sessions.read({ username: 'player', ...span })).toEqual([]);
  });

  it('files a session once when its start moves to another month', () => {
    sessions.record(id, input);
    sessions.record(id, { ...input, started: '2026-04-30T23:59:00Z', lastPlayed: '2026-05-01T00:10:00Z' });
    expect(readdirSync(root).sort()).toEqual(['2026-04.yml', '2026-05.yml']);
    expect(sessions.store.between(0, Date.parse('2026-06-01T00:00:00Z'))).toHaveLength(1);
  });

  it.each([
    ['an ID that is a path', '../x', input],
    ['times out of order', other, { ...input, lastPlayed: '2026-05-04T09:00:00Z' }],
    ['more than a day', other, { ...input, lastPlayed: '2026-05-06T10:00:00Z' }],
    ['the future', other, { ...input, started: '2027-01-01T00:00:00Z', lastPlayed: '2027-01-01T00:01:00Z' }],
    ['no notes', other, { ...input, notes: 0 }],
    ['nothing', other, undefined],
  ])('refuses %s', (_name, key, body) => {
    expect(() => sessions.record(key, body)).toThrow(expect.objectContaining({ status: 400 }));
  });

  it('refuses a claim on a session it does not have, or with nobody signed in', () => {
    expect(() => sessions.claim(other, 'player', true)).toThrow(expect.objectContaining({ status: 404 }));
    expect(() => sessions.claim(other, null, true)).toThrow(expect.objectContaining({ status: 403 }));
  });

  it('does not write over a file it cannot understand', () => {
    writeFileSync(join(root, '2026-05.yml'), 'schema: piano.sessions/v1\n');
    expect(() => sessions.record(id, input)).toThrow('no sessions list');
  });
});
