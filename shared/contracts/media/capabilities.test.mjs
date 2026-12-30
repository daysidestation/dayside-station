import { describe, it, expect } from 'vitest';
import { CAPABILITY_GROUPS, GAME_RUNTIMES, normalizeCapabilities, capabilityOfCommand, commandAllowed, gameRuntime } from './capabilities.mjs';
import { COMMAND_KINDS } from './commands.mjs';

describe('normalizeCapabilities', () => {
  it('keeps the groups as lists of words, in order, without duplicates', () => {
    expect(normalizeCapabilities({ transport: ['play', 'play', 'pause'], queue: [], config: ['volume'], input: ['home'], load: ['play-now'] }))
      .toEqual({ transport: ['play', 'pause'], queue: [], config: ['volume'], input: ['home'], load: ['play-now'], reading: [], games: [] });
    expect(CAPABILITY_GROUPS).toEqual(['transport', 'queue', 'config', 'input', 'load', 'reading', 'games']);
  });
  it('is null (unknown) for anything a receiver did not say: nothing, a non-object, junk, or only empty lists', () => {
    for (const raw of [undefined, null, 'x', 7, [], {}, { transport: [] }, { transport: 'play' }, { other: ['a'] }, { transport: [1, null, ''] }]) {
      expect(normalizeCapabilities(raw)).toBeNull();
    }
  });
  it('drops non-string and over-long words and unknown groups; a missing group is an empty list', () => {
    expect(normalizeCapabilities({ transport: ['play', 3, 'x'.repeat(65)], bogus: ['a'] }))
      .toEqual({ transport: ['play'], queue: [], config: [], input: [], load: [], reading: [], games: [] });
  });
});

describe('capabilityOfCommand', () => {
  const env = (command, params) => ({ command, params });
  it('maps an envelope to the group and word a receiver advertises it under', () => {
    expect(capabilityOfCommand(env('transport', { action: 'seekRel' }))).toEqual({ group: 'transport', word: 'seekRel' });
    expect(capabilityOfCommand(env('input', { action: 'navigate', direction: 'up' }))).toEqual({ group: 'input', word: 'navigate' });
    expect(capabilityOfCommand(env('config', { setting: 'volume' }))).toEqual({ group: 'config', word: 'volume' });
    expect(capabilityOfCommand(env('queue', { op: 'remove' }))).toEqual({ group: 'queue', word: 'remove' });
  });
  it('a load is a queue command that puts content on the screen, or a display', () => {
    expect(capabilityOfCommand(env('queue', { op: 'play-now' }))).toEqual({ group: 'load', word: 'play-now' });
    expect(capabilityOfCommand(env('queue', {}))).toEqual({ group: 'load', word: 'play-now' });
    expect(capabilityOfCommand(env('queue', { op: 'add' }))).toEqual({ group: 'load', word: 'add' });
    expect(capabilityOfCommand(env('display', { contentId: 'x' }))).toEqual({ group: 'load', word: 'display' });
  });
  it('is null for kinds receivers do not list (system, session, handoff, adopt-snapshot, stage)', () => {
    for (const k of ['system', 'session', 'handoff', 'adopt-snapshot', 'stage']) expect(capabilityOfCommand(env(k, { action: 'wake' }))).toBeNull();
  });
});

describe('commandAllowed', () => {
  const caps = { transport: ['play'], queue: [], config: [], input: ['home'], load: ['play-now'] };
  it('allows everything when capabilities are unknown (null)', () => {
    expect(commandAllowed(null, { command: 'queue', params: { op: 'clear' } })).toEqual({ allowed: true });
  });
  it('refuses a command outside the list, naming it', () => {
    expect(commandAllowed(caps, { command: 'input', params: { action: 'navigate' } }))
      .toEqual({ allowed: false, group: 'input', word: 'navigate' });
    expect(commandAllowed(caps, { command: 'queue', params: { op: 'clear' } })).toMatchObject({ allowed: false, group: 'queue' });
  });
  it('allows listed words and kinds nobody lists', () => {
    expect(commandAllowed(caps, { command: 'transport', params: { action: 'play' } })).toEqual({ allowed: true });
    expect(commandAllowed(caps, { command: 'system', params: { action: 'sleep' } })).toEqual({ allowed: true });
  });
});

describe('reading', () => {
  it('is a capability group', () => {
    expect(CAPABILITY_GROUPS).toContain('reading');
    expect(normalizeCapabilities({ reading: ['turn', 'zoom'] }))
      .toEqual({ transport: [], queue: [], config: [], input: [], load: [], reading: ['turn', 'zoom'], games: [] });
  });
  it('a reading command is advertised under its action', () => {
    expect(capabilityOfCommand({ command: 'reading', params: { action: 'turn', to: 'next' } }))
      .toEqual({ group: 'reading', word: 'turn' });
  });
});

describe('games', () => {
  it('names the runtime a device has for a game system', () => {
    for (const runtime of GAME_RUNTIMES) expect(gameRuntime({ games: [`gbc:${runtime}`] }, 'gbc')).toBe(runtime);
    expect(gameRuntime(normalizeCapabilities({ load: ['display'], games: ['gb:native', 'gbc:web'] }), 'gbc')).toBe('web');
  });
  it('is null for a system the device did not list', () => {
    expect(gameRuntime({ games: ['gbc:web'] }, 'gb')).toBeNull();
  });
  it('is null for a device that says nothing about games, so it is not offered', () => {
    for (const capabilities of [null, undefined, {}, { games: [] }]) expect(gameRuntime(capabilities, 'gbc')).toBeNull();
  });
  it('is null for a word with an unknown runtime, or none', () => {
    for (const word of ['gbc:magic', 'gbc:', 'gbc']) expect(gameRuntime({ games: [word] }, 'gbc')).toBeNull();
  });
  it('is null for a list or a word that is not what the contract says', () => {
    for (const games of ['gbc:web', [3], [null], {}]) expect(gameRuntime({ games }, 'gbc')).toBeNull();
    expect(gameRuntime({ games: [3, 'gbc:web'] }, 'gbc')).toBe('web');
  });
  it('takes the first word when a system is listed twice', () => {
    expect(gameRuntime({ games: ['gbc:native', 'gbc:web'] }, 'gbc')).toBe('native');
    expect(gameRuntime({ games: ['gbc:magic', 'gbc:web'] }, 'gbc')).toBeNull();
  });
  it('changes no answer about a command', () => {
    const caps = { transport: ['play'], queue: [], config: [], input: [], load: ['display'], reading: [] };
    for (const command of COMMAND_KINDS) {
      for (const params of [{}, { action: 'play' }, { contentId: 'app:game/x' }]) {
        expect(commandAllowed({ ...caps, games: ['gbc:web'] }, { command, params })).toEqual(commandAllowed(caps, { command, params }));
      }
    }
  });
});
