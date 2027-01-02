import { describe, expect, it } from 'vitest';
import {
  ANSWER_KEYS, ANSWER_KEY_NAMES, dropMasked, isMasked, maskAnswerKeys, subscribeMask,
} from '../../../games/together/browser/together.mjs';
import { comboNotesForKeyboard } from './game-platform/launcher/comboForKeyboard.js';
import { LAUNCHER_NOTES } from './game-platform/launcher/launcherNotes.js';
import { SECONDARY_NOTES, SELECTION_NOTES } from './game-platform/input/useNoteSelection.js';
import { recognizeGesture } from './PianoChessGame/chordGestures.js';
import { DEFAULT_CONFIG } from './PianoConnectFour/pianoConnectFourModel.js';

const CHESS_STAFF = [47, 48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72];

describe('the answer keys', () => {
  const answers = [ANSWER_KEYS.play, ANSWER_KEYS.notNow];

  it('are C7 and G6, on both boards', () => {
    expect(ANSWER_KEYS).toEqual({ play: 96, notNow: 91 });
    expect(ANSWER_KEY_NAMES).toEqual({ play: 'C7', notNow: 'G6' });
    for (const note of answers) {
      expect(note >= 28 && note <= 103).toBe(true);
      expect(note >= 21 && note <= 108).toBe(true);
    }
  });

  it('are in no addressing, launcher, selection or combo key set', () => {
    const sets = { LAUNCHER_NOTES, SELECTION_NOTES, SECONDARY_NOTES, CHESS_STAFF, columns: DEFAULT_CONFIG.column_notes };
    for (const [name, notes] of Object.entries(sets)) {
      for (const note of answers) expect(notes, `${note} in ${name}`).not.toContain(note);
    }
    for (const pair of [comboNotesForKeyboard({ startNote: 28, endNote: 103 }), comboNotesForKeyboard({ startNote: 21, endNote: 108 })]) {
      for (const note of answers) expect(pair).not.toContain(note);
    }
    expect(recognizeGesture(answers)).toBeNull();
  });
});

describe('the mask', () => {
  it('drops the answer keys only while held, and never another key', () => {
    expect(dropMasked(96)).toBe(false);
    const release = maskAnswerKeys();
    expect(dropMasked(96)).toBe(true);
    expect(dropMasked(91)).toBe(true);
    expect(dropMasked(60)).toBe(false);
    release();
    expect(dropMasked(96)).toBe(false);
  });

  it('is reference-counted: two masks and one release stay masked', () => {
    const first = maskAnswerKeys();
    const second = maskAnswerKeys();
    first();
    first();
    expect(isMasked(96)).toBe(true);
    second();
    expect(isMasked(96)).toBe(false);
  });

  it('tells subscribers when it turns on and off', () => {
    const seen = [];
    const off = subscribeMask((on) => seen.push(on));
    const a = maskAnswerKeys();
    const b = maskAnswerKeys();
    b(); a();
    off();
    expect(seen).toEqual([true, true, false]);
  });
});
