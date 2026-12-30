import { expect, it } from 'vitest';
import { fromMidi, readMessage } from './messages.mjs';

it('reads notes, the pedal and state, and drops anything else', () => {
  expect(readMessage({ type: 'note', note: 60, velocity: 90, extra: 1 })).toEqual({ type: 'note', note: 60, velocity: 90 });
  expect(readMessage({ type: 'state', held: [60, 'x', 200], camera: 1, mic: true })).toEqual({ type: 'state', held: [60], camera: false, mic: true, sounding: false, voice: null, speaker: null });
  expect(readMessage({ type: 'state', held: [], voice: 40, speaker: false })).toMatchObject({ voice: 40, speaker: false });
  expect(readMessage({ type: 'set', voice: 0 })).toEqual({ type: 'set', voice: 0 });
  for (const bad of [null, {}, { type: 'note', note: 128, velocity: 1 }, { type: 'note', note: 60 }, { type: 'pedal', value: 1.5 }, { type: 'set', voice: 101 }]) expect(readMessage(bad)).toBeNull();
});
it('turns MIDI into messages and leaves the accompaniment channels out', () => {
  expect(fromMidi([0x90, 60, 80])).toEqual({ type: 'note', note: 60, velocity: 80 });
  expect(fromMidi([0x90, 60, 0])).toEqual({ type: 'note', note: 60, velocity: 0 });
  expect(fromMidi([0x81, 60, 64])).toEqual({ type: 'note', note: 60, velocity: 0 });
  expect(fromMidi([0xb0, 64, 127])).toEqual({ type: 'pedal', value: 127 });
  for (const other of [[0x99, 38, 100], [0xb0, 7, 100], [0xfe]]) expect(fromMidi(other)).toBeNull();
});
