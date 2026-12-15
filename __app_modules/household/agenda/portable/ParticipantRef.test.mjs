import { describe, expect, it } from 'vitest';
import { ParticipantRef } from './ParticipantRef.mjs';

describe('ParticipantRef', () => {
  it.each([
    ['user:parent-1', 'user', 'parent-1', 'parent-1', 'user-parent-1'],
    ['user:child-1', 'user', 'child-1', 'child-1', 'user-child-1'],
    ['guest:guest-1', 'guest', 'guest-1', 'guest:guest-1', 'guest-guest-1'],
  ])('%s parses, round-trips and spells its runtime and entry forms', (text, kind, id, runtimeId, entryKey) => {
    const ref = ParticipantRef.parse(text);
    expect(ref.kind).toBe(kind);
    expect(ref.id).toBe(id);
    expect(ref.toString()).toBe(text);
    expect(ref.toJSON()).toBe(text);
    expect(ref.runtimeId()).toBe(runtimeId);
    expect(ref.entryKey()).toBe(entryKey);
    expect(ParticipantRef.parse(ref.toString()).equals(ref)).toBe(true);
    expect(ParticipantRef.of(kind, id).equals(ref)).toBe(true);
    expect(ParticipantRef.fromPerson({ kind, id }).equals(ref)).toBe(true);
  });

  it('ParticipantRef rejects anon:', () => {
    expect(() => ParticipantRef.parse('anon:scope-a:0')).toThrow(
      expect.objectContaining({ name: 'ValidationError', code: 'invalid_participant_ref', field: 'participant' }),
    );
    expect(() => ParticipantRef.of('anon', 'x')).toThrow(expect.objectContaining({ code: 'invalid_participant_ref' }));
    expect(ParticipantRef.tryParse('anon:x')).toBeNull();
  });

  it.each([
    ['robot:x'], ['user:'], [':x'], ['user'], ['user:-x'], ['user:a b'], ['user:a:b'], [`user:${'a'.repeat(129)}`], [42], [null],
  ])('refuses %s', (text) => {
    expect(() => ParticipantRef.parse(text)).toThrow(expect.objectContaining({ code: 'invalid_participant_ref', field: 'participant' }));
    expect(ParticipantRef.tryParse(text)).toBeNull();
  });

  it('accepts dots and underscores in an id, up to 128 characters', () => {
    expect(ParticipantRef.parse('user:a.b_c').id).toBe('a.b_c');
    expect(ParticipantRef.parse(`user:${'a'.repeat(128)}`).id).toHaveLength(128);
  });

  it('equals compares kind and id', () => {
    expect(ParticipantRef.parse('user:child-1').equals(ParticipantRef.parse('guest:child-1'))).toBe(false);
    expect(ParticipantRef.parse('user:child-1').equals('user:child-1')).toBe(false);
  });

  it('is frozen and serialises as its canonical string', () => {
    const ref = ParticipantRef.parse('user:child-1');
    expect(Object.isFrozen(ref)).toBe(true);
    expect(() => { ref.kind = 'guest'; }).toThrow();
    expect(JSON.stringify({ ref })).toBe('{"ref":"user:child-1"}');
  });
});
