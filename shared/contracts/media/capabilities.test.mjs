import { describe, it, expect } from 'vitest';
import { CAPABILITY_GROUPS, normalizeCapabilities, capabilityOfCommand, commandAllowed } from './capabilities.mjs';

describe('normalizeCapabilities', () => {
  it('keeps the groups as lists of words, in order, without duplicates', () => {
    expect(normalizeCapabilities({ transport: ['play', 'play', 'pause'], queue: [], config: ['volume'], input: ['home'], load: ['play-now'] }))
      .toEqual({ transport: ['play', 'pause'], queue: [], config: ['volume'], input: ['home'], load: ['play-now'], reading: [] });
    expect(CAPABILITY_GROUPS).toEqual(['transport', 'queue', 'config', 'input', 'load', 'reading']);
  });
  it('is null (unknown) for anything a receiver did not say: nothing, a non-object, junk, or only empty lists', () => {
    for (const raw of [undefined, null, 'x', 7, [], {}, { transport: [] }, { transport: 'play' }, { other: ['a'] }, { transport: [1, null, ''] }]) {
      expect(normalizeCapabilities(raw)).toBeNull();
    }
  });
  it('drops non-string and over-long words and unknown groups; a missing group is an empty list', () => {
    expect(normalizeCapabilities({ transport: ['play', 3, 'x'.repeat(65)], bogus: ['a'] }))
      .toEqual({ transport: ['play'], queue: [], config: [], input: [], load: [], reading: [] });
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
      .toEqual({ transport: [], queue: [], config: [], input: [], load: [], reading: ['turn', 'zoom'] });
  });
  it('a reading command is advertised under its action', () => {
    expect(capabilityOfCommand({ command: 'reading', params: { action: 'turn', to: 'next' } }))
      .toEqual({ group: 'reading', word: 'turn' });
  });
});
