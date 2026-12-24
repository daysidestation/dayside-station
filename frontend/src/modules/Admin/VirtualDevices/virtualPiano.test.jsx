import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useWebMidiBLE } from '../../../../../__app_modules/learning/piano/browser/PianoKiosk/useWebMidiBLE.js';
import { offerVirtualPiano } from './virtualPiano.js';
import { createPianoVoice } from './pianoVoice.js';

const bus = vi.hoisted(() => ({ hear: null, stop: null }));
vi.mock('../../../services/WebSocketService.js', () => ({ wsService: { subscribe: (_topics, hear) => { bus.hear = hear; return bus.stop; } } }));
const says = (event, note, velocity = 84) => bus.hear({ topic: 'midi', type: 'note', data: { event, note, velocity } });

let midi; let undo; let heard;
const Page = () => { midi = useWebMidiBLE(); React.useEffect(() => midi.subscribe(({ type, note }) => heard.push([type, note])), [midi.subscribe]); return null; };
beforeEach(() => { bus.stop = vi.fn(); heard = []; localStorage.clear(); });
afterEach(() => { cleanup(); undo?.(); undo = null; delete navigator.requestMIDIAccess; });

it('is the piano a page finds in the browser, and its notes arrive as from a cable', async () => {
  undo = offerVirtualPiano();
  render(<Page />);
  await act(() => midi.connect());
  expect([midi.status, midi.inputName, midi.outputConnected]).toEqual(['connected', 'Virtual piano', true]);
  act(() => { says('note_on', 60); says('note_off', 60, 0); bus.hear({ topic: 'midi', type: 'session', data: { event: 'session_end' } }); });
  expect(heard).toEqual([['note_on', 60], ['note_off', 60]]);
});

it("keeps a visitor's own piano working, and gives the browser back afterwards", async () => {
  const own = { id: 'own', name: 'Own piano', onmidimessage: null };
  const real = vi.fn(async () => ({ inputs: new Map([['own', own]]), outputs: new Map([['out', { id: 'out', name: 'Own piano', state: 'connected' }]]) }));
  navigator.requestMIDIAccess = real;
  undo = offerVirtualPiano();
  render(<Page />);
  await act(() => midi.connect());
  await act(() => new Promise((done) => setTimeout(done, 300)));
  act(() => { own.onmidimessage({ data: new Uint8Array([0x90, 62, 70]), timeStamp: performance.now() }); says('note_on', 60); });
  expect(heard).toEqual([['note_on', 62], ['note_on', 60]]);
  expect(midi.outputName).toBe('Own piano');
  undo(); undo = null;
  expect(bus.stop).toHaveBeenCalled();
  expect(navigator.requestMIDIAccess).toBe(real);
});

/** A browser's sound, as far as the voice uses it: which notes were begun and let go. */
function fakeSound() {
  const strings = [];
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} });
  vi.stubGlobal('AudioContext', class {
    constructor() { Object.assign(this, { currentTime: 0, state: 'running', destination: {}, close: vi.fn() }); }
    createGain() { return { gain: param(), connect() {} }; }
    createOscillator() { const string = { frequency: param(), connect() {}, start() {}, stops: 0, stop() { string.stops += 1; } }; strings.push(string); return string; }
  });
  return { sounding: () => strings.filter(({ stops }) => stops === 1).length };
}

it('sounds in a tab with a piano page, and nowhere else', async () => {
  const { sounding } = fakeSound();
  undo = offerVirtualPiano({ voice: createPianoVoice({ load: () => Promise.reject(new Error('not installed')) }) });
  says('note_on', 60);
  expect(sounding()).toBe(0);
  render(<Page />);
  await act(() => midi.connect());
  act(() => says('note_on', 60));
  expect(sounding()).toBe(2);
  act(() => says('note_off', 60, 0));
  expect(sounding()).toBe(0);
  vi.unstubAllGlobals();
});

it("plays the app's own piano once it is there, also what the page sends to the piano", async () => {
  fakeSound();
  const synth = { noteOn: vi.fn(), noteOff: vi.fn(), dispose: vi.fn() };
  const voice = createPianoVoice({ load: async () => synth });
  voice.play([0x90, 60, 80]); voice.play([0x80, 60, 0]);
  await Promise.resolve(); await Promise.resolve();
  voice.play([0xb0, 7, 100]);
  voice.play([0x90, 64, 80]);
  voice.play([0x90, 67, 80], performance.now() + 60_000);
  expect(synth.noteOn.mock.calls).toEqual([[0, 64, 80]]);
  voice.hush();
  expect(synth.noteOff).toHaveBeenCalledWith(0, 64);
  voice.close();
  expect(synth.dispose).toHaveBeenCalled();
  vi.unstubAllGlobals();
});
