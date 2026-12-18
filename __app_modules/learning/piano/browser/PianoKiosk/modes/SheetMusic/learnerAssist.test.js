import { describe, it, expect } from 'vitest';
import { resolveLearnerAssist, keyboardHintPolicyFor, keyReminderFor, wrongNoteGhostsFor } from './learnerAssist.js';

const learners = { ' Kid ': { collection: 'files:docs/sheet-music/first-notes', keyboardHints: 'always', wrongNoteGhosts: true } };

describe('resolveLearnerAssist', () => {
  it('finds the learner by trimmed, case-folded id', () => {
    expect(resolveLearnerAssist(learners, 'KID')).toEqual({
      collection: 'files:docs/sheet-music/first-notes', keyboardHints: 'always', wrongNoteGhosts: true, hands: 'both', keyAccidentals: 'auto', perform: 'free',
    });
  });

  it('answers today\'s behaviour for anyone without an entry, and for junk', () => {
    const none = { collection: null, keyboardHints: null, wrongNoteGhosts: null, hands: 'both', keyAccidentals: 'auto', perform: 'free' };
    expect(resolveLearnerAssist(learners, 'sib')).toEqual(none);
    expect(resolveLearnerAssist(null, 'kid')).toEqual(none);
    expect(resolveLearnerAssist(learners, null)).toEqual(none);
    expect(resolveLearnerAssist({ kid: { keyboardHints: 'loud', wrongNoteGhosts: 'yes' } }, 'kid')).toEqual(none);
  });
});

describe('resolveLearnerAssist — perform', () => {
  it('a learner set to `perform: guided` gets guided Perform', () => {
    expect(resolveLearnerAssist({ kid: { perform: 'guided' } }, 'Kid').perform).toBe('guided');
  });
  it('keeps its other settings beside it', () => {
    expect(resolveLearnerAssist({ kid: { perform: 'guided', hands: 'right' } }, 'kid')).toMatchObject({ perform: 'guided', hands: 'right' });
  });
  it('is free by default, when set to free, and for any unknown or invalid value', () => {
    expect(resolveLearnerAssist({ kid: {} }, 'kid').perform).toBe('free');
    expect(resolveLearnerAssist({ kid: { perform: 'free' } }, 'kid').perform).toBe('free');
    for (const junk of ['Guided', 'on', true, 1, null, { guided: true }]) {
      expect(resolveLearnerAssist({ kid: { perform: junk } }, 'kid').perform).toBe('free');
    }
    expect(resolveLearnerAssist({ kid: { perform: 'guided' } }, 'sib').perform).toBe('free');
    expect(resolveLearnerAssist(null, 'kid').perform).toBe('free');
  });
});

describe('keyboardHintPolicyFor', () => {
  const always = { keyboardHints: 'always' };
  it('keeps the reading defaults without an assist: help after a wrong note, nothing on the check', () => {
    expect(keyboardHintPolicyFor(null)).toBe('after-wrong');
    expect(keyboardHintPolicyFor(null, { check: true })).toBe('never');
  });
  it('lights every take, the check included, for a learner set to always', () => {
    expect(keyboardHintPolicyFor(always)).toBe('always');
    expect(keyboardHintPolicyFor(always, { check: true })).toBe('always');
  });
  it('the first take after a no-beat step-back lights the key before any mistake, then eases to after-wrong', () => {
    expect(keyboardHintPolicyFor(null, { rhythm: false, check: false, regression: 'first' })).toBe('always');
    expect(keyboardHintPolicyFor(null, { rhythm: false, check: false, regression: 'later' })).toBe('after-wrong');
  });
  it('a learner\'s own setting still wins over the step-back, and the Silver check stays dark', () => {
    expect(keyboardHintPolicyFor({ keyboardHints: 'never' }, { regression: 'first' })).toBe('never');
    expect(keyboardHintPolicyFor({ keyboardHints: 'after-wrong' }, { regression: 'first' })).toBe('after-wrong');
    expect(keyboardHintPolicyFor(null, { check: true, regression: 'first' })).toBe('never');
    expect(keyboardHintPolicyFor(null, { rhythm: true, regression: 'first' })).toBe('never');
  });
  it('never lights the pitch-free rhythm step', () => {
    expect(keyboardHintPolicyFor(always, { rhythm: true })).toBe('never');
  });
});

describe('wrongNoteGhostsFor', () => {
  it('defaults the ghost on for free note steps, off on the check, the rhythm step and timed steps', () => {
    expect(resolveLearnerAssist({ kid: { wrongNoteGhosts: false } }, 'kid').wrongNoteGhosts).toBe(false);
    expect(wrongNoteGhostsFor(null, { mode: 'free' })).toBe(true);
    expect(wrongNoteGhostsFor({ wrongNoteGhosts: null }, { mode: 'free' })).toBe(true);
    expect(wrongNoteGhostsFor(null, { mode: 'free', check: true })).toBe(false);
    expect(wrongNoteGhostsFor(null, { mode: 'free', rhythm: true })).toBe(false);
    expect(wrongNoteGhostsFor(null, { mode: 'cued' })).toBe(false);
  });
  it('a learner set to false never gets it; true keeps it wherever it applies, never on the rhythm step', () => {
    expect(wrongNoteGhostsFor({ wrongNoteGhosts: false }, { mode: 'free' })).toBe(false);
    expect(wrongNoteGhostsFor({ wrongNoteGhosts: true }, { mode: 'cued' })).toBe(true);
    expect(wrongNoteGhostsFor({ wrongNoteGhosts: true }, { mode: 'free', check: true })).toBe(true);
    expect(wrongNoteGhostsFor({ wrongNoteGhosts: true }, { mode: 'free', rhythm: true })).toBe(false);
  });
});

describe('learner hands', () => {
  it('reads hands: right, and treats anything else as both', () => {
    expect(resolveLearnerAssist({ kid: { hands: 'right' } }, 'kid').hands).toBe('right');
    expect(resolveLearnerAssist({ kid: { hands: 'left' } }, 'kid').hands).toBe('both');
    expect(resolveLearnerAssist({ kid: {} }, 'kid').hands).toBe('both');
    expect(resolveLearnerAssist({}, 'kid').hands).toBe('both');
  });
});

describe('keyAccidentals', () => {
  it('reads always | never | auto, defaulting to auto', () => {
    expect(resolveLearnerAssist({ kid: { keyAccidentals: 'always' } }, 'kid').keyAccidentals).toBe('always');
    expect(resolveLearnerAssist({ kid: { keyAccidentals: 'never' } }, 'kid').keyAccidentals).toBe('never');
    expect(resolveLearnerAssist({ kid: { keyAccidentals: 'sometimes' } }, 'kid').keyAccidentals).toBe('auto');
    expect(resolveLearnerAssist(null, 'kid').keyAccidentals).toBe('auto');
  });
});

describe('keyReminderFor', () => {
  it('reads the household default and lets a learner override each field', () => {
    const sheetmusic = { keyAccidentals: { after: 1, minutes: 10 }, learners: { Kid: { keyAccidentalsMinutes: 5 }, sib: { keyAccidentalsAfter: 2, keyAccidentalsMinutes: 20 } } };
    expect(keyReminderFor(sheetmusic, 'other')).toEqual({ after: 1, minutes: 10 });
    expect(keyReminderFor(sheetmusic, 'kid')).toEqual({ after: 1, minutes: 5 });
    expect(keyReminderFor(sheetmusic, 'sib')).toEqual({ after: 2, minutes: 20 });
  });
  it('is empty when nothing is configured (the plan then uses after 3, no expiry)', () => {
    expect(keyReminderFor(null, 'kid')).toEqual({});
    expect(keyReminderFor({ learners: { kid: { keyAccidentals: 'auto' } } }, 'kid')).toEqual({});
  });
});
