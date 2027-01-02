// @vitest-environment dayside-dom
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { maskAnswerKeys } from '../../../../games/together/browser/together.mjs';
import { useWebMidiBLE } from './useWebMidiBLE.js';

describe('the kiosk note stream and the answer keys', () => {
  it('keeps masked keys out of games, and in the answer feed', () => {
    const { result } = renderHook(() => useWebMidiBLE({ acquireInput: false }));
    const games = () => result.current.notes.getSnapshot();
    const answers = () => result.current.answerNotes.getSnapshot();
    const heard = [];
    result.current.subscribe((event) => heard.push(`${event.type}:${event.note}`));
    const release = maskAnswerKeys();
    act(() => {
      result.current.feedNote('note_on', 96, 90);
      result.current.feedNote('note_on', 91, 90);
      result.current.feedNote('note_on', 60, 90);
    });
    expect([...games().activeNotes.keys()]).toEqual([60]);
    expect(games().noteHistory.map((n) => n.note)).toEqual([60]);
    expect([...answers().activeNotes.keys()].sort()).toEqual([60, 91, 96]);
    expect(heard).toEqual(['note_on:60']);
    act(() => { result.current.feedNote('note_off', 96, 0); result.current.feedNote('note_off', 91, 0); });
    expect([...answers().activeNotes.keys()]).toEqual([60]);
    release();
    act(() => result.current.feedNote('note_on', 96, 90));
    expect(games().activeNotes.has(96)).toBe(true);
  });
});
