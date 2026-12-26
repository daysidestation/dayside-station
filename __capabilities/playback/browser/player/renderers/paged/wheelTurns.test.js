import { describe, expect, it } from 'vitest';
import { createWheelTurns } from './wheelTurns.js';

const play = (turns, events) => events.map(([at, delta, extra]) => turns.turn({ deltaMode: 0, wheelDelta: -3 * delta, ...extra }, delta, at)).filter(Boolean);
const notch = { wheelDelta: -120 };

describe('createWheelTurns', () => {
  it('turns one page for a trackpad flick, however long it glides', () => {
    const glide = [1, 4, 12, 27, 44, 51, 46, 38, 31, 25, 19, 14, 10, 7, 5, 3, 2, 1, 1].map((delta, i) => [i * 16, delta]);
    expect(play(createWheelTurns(), glide)).toEqual([1]);
  });

  it('takes a second flick made before the first has stopped gliding', () => {
    const flick = (from) => [12, 44, 51, 38, 25, 14, 7].map((delta, i) => [from + i * 16, delta]);
    const tail = Array.from({ length: 14 }, (_, i) => [112 + i * 16, 5]);
    expect(play(createWheelTurns(), [...flick(0), ...tail, ...flick(340)])).toEqual([1, 1]);
  });

  it('turns one page for each click of a mouse wheel, however small its step', () => {
    expect(play(createWheelTurns(), [[0, 4, notch], [300, 4, notch], [600, -4, { wheelDelta: 120 }]])).toEqual([1, 1, -1]);
    expect(play(createWheelTurns(), [[0, 3, { deltaMode: 1, wheelDelta: undefined }]])).toEqual([1]);
  });

  it('ignores a finger resting on the trackpad', () => {
    expect(play(createWheelTurns(), Array.from({ length: 20 }, (_, i) => [i * 16, i % 2 ? 2 : -2]))).toEqual([]);
  });

  it('does not turn the page with the end of a gesture that moved the view', () => {
    const turns = createWheelTurns();
    turns.hold(40, 0);
    turns.hold(30, 16);
    expect(play(turns, [[32, 22], [48, 15], [64, 9]])).toEqual([]);
    expect(play(turns, [[400, 40]])).toEqual([1]);
  });
});
