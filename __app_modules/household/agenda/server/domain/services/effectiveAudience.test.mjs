import { describe, expect, it } from 'vitest';
import { effectiveAudience } from './effectiveAudience.mjs';
import { AudienceSelector } from '../value-objects/AudienceSelector.mjs';
import { ParticipantRef } from '../../../portable/ParticipantRef.mjs';

const standing = ['user:parent-1', 'user:child-1'];

describe('effectiveAudience', () => {
  it.each([
    ['everyone standing', {}, undefined, ['user:parent-1', 'user:child-1']],
    ['away is removed', { away: ['user:parent-1'] }, undefined, ['user:child-1']],
    ['added follows standing', { added: ['guest:guest-1'] }, undefined, ['user:parent-1', 'user:child-1', 'guest:guest-1']],
    ['added twice counts once', { added: ['user:child-1', 'guest:guest-1', 'guest:guest-1'] }, undefined, ['user:parent-1', 'user:child-1', 'guest:guest-1']],
    ['added wins over away', { away: ['user:child-1'], added: ['user:child-1'] }, undefined, ['user:parent-1', 'user:child-1']],
    ['only', { added: ['guest:guest-1'] }, { only: ['guest:guest-1', 'user:parent-1'] }, ['user:parent-1', 'guest:guest-1']],
    ['except', { away: ['user:parent-1'], added: ['guest:guest-1'] }, { except: ['guest:guest-1'] }, ['user:child-1']],
  ])('standing − away + added, filtered by only/except: %s', (_name, presence, selector, expected) => {
    const result = effectiveAudience({ standing, presence: { away: [], added: [], ...presence }, selector: AudienceSelector.from(selector) });
    expect(result.every((ref) => ref instanceof ParticipantRef)).toBe(true);
    expect(result.map(String)).toEqual(expected);
  });

  it('accepts refs, selector json, and a missing presence; never mutates its input', () => {
    const refs = standing.map((text) => ParticipantRef.parse(text));
    const copy = [...refs];
    expect(effectiveAudience({ standing: refs, selector: { except: ['user:parent-1'] } }).map(String)).toEqual(['user:child-1']);
    expect(refs).toEqual(copy);
  });

  it('refuses an anonymous ref', () => {
    expect(() => effectiveAudience({ standing: ['anon:x'] })).toThrow(expect.objectContaining({ code: 'invalid_participant_ref' }));
  });
});
