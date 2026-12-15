import { describe, expect, it } from 'vitest';
import { AudienceSelector } from './AudienceSelector.mjs';
import { ParticipantRef } from '../../../portable/ParticipantRef.mjs';

const people = ['user:parent-1', 'user:child-1', 'guest:guest-1'].map((text) => ParticipantRef.parse(text));
const names = (refs) => refs.map(String);

describe('AudienceSelector', () => {
  it.each([
    [undefined, ['user:parent-1', 'user:child-1', 'guest:guest-1'], { all: true }],
    [null, ['user:parent-1', 'user:child-1', 'guest:guest-1'], { all: true }],
    [{ all: true }, ['user:parent-1', 'user:child-1', 'guest:guest-1'], { all: true }],
    [{ only: ['guest:guest-1', 'user:child-1'] }, ['user:child-1', 'guest:guest-1'], { only: ['guest:guest-1', 'user:child-1'] }],
    [{ except: ['user:parent-1'] }, ['user:child-1', 'guest:guest-1'], { except: ['user:parent-1'] }],
  ])('%j applies in input order and round-trips', (json, expected, written) => {
    const selector = AudienceSelector.from(json);
    expect(names(selector.apply(people))).toEqual(expected);
    expect(selector.toPlain()).toEqual(written);
    expect(AudienceSelector.from(selector.toPlain()).toPlain()).toEqual(written);
  });

  it('builds from refs or strings', () => {
    expect(AudienceSelector.only([people[1]]).toPlain()).toEqual({ only: ['user:child-1'] });
    expect(AudienceSelector.except(['user:child-1']).toPlain()).toEqual({ except: ['user:child-1'] });
    expect(AudienceSelector.all().mode).toBe('all');
  });

  it.each([[{ only: ['anon:x'] }, 'invalid_participant_ref'], [{ only: 'user:child-1' }, 'invalid_audience'], [{ some: [] }, 'invalid_audience'], [{ only: [], except: [] }, 'invalid_audience'], [{ all: false }, 'invalid_audience']])('refuses %j', (json, code) => {
    expect(() => AudienceSelector.from(json)).toThrow(expect.objectContaining({ name: 'ValidationError', code }));
  });

  it('is frozen', () => {
    const selector = AudienceSelector.only(['user:child-1']);
    expect(Object.isFrozen(selector)).toBe(true);
    expect(() => { selector.mode = 'all'; }).toThrow();
  });
});
