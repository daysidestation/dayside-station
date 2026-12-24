import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useWebMidiBLE } from '../../../../../__app_modules/learning/piano/browser/PianoKiosk/useWebMidiBLE.js';
import { offerVirtualPiano } from './virtualPiano.js';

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
