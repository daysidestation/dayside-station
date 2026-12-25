import { wsService } from '../../../services/WebSocketService.js';
import { createAppLogger } from '../../../lib/ui/createAppLogger.js';
import { createPianoVoice } from './pianoVoice.js';

const logger = createAppLogger('virtual-piano');

/** A note of the household's piano as the bytes a MIDI cable carries. */
export function midiBytes({ type, data }) {
  if (type !== 'note' || !Number.isInteger(data?.note)) return null;
  return new Uint8Array(data.event === 'note_on' ? [0x90, data.note, data.velocity] : [0x80, data.note, 0]);
}

/**
 * Lets the browser's own MIDI access include the demo's virtual piano, so every
 * piano page plays from it as from a cable. A visitor's real piano still works:
 * its notes come through the same input, and what the page sends goes to it.
 * The virtual piano sounds in the tab where a page has asked for a piano, and
 * nowhere else, so that a room full of screens has one piano.
 * Returns how to undo it.
 */
export function offerVirtualPiano({ voice = createPianoVoice() } = {}) {
  const before = Object.getOwnPropertyDescriptor(navigator, 'requestMIDIAccess');
  const real = navigator.requestMIDIAccess;
  const input = new EventTarget();
  Object.assign(input, { id: 'virtual-piano', name: 'Virtual piano', manufacturer: 'Demo', type: 'input', state: 'connected', connection: 'open', onmidimessage: null, open: async () => input, close: async () => input });
  let asked = false;
  // A piano also listens: it is sent its sound settings and what it should play.
  const output = { id: 'virtual-piano-out', name: 'Virtual piano', manufacturer: 'Demo', type: 'output', state: 'connected', connection: 'open', send: (data, at) => voice.play(data, at), clear: () => voice.hush(), open: async () => output, close: async () => output };
  const play = (data, timeStamp = performance.now()) => input.onmidimessage?.({ data, timeStamp, target: input });
  const stop = wsService.subscribe(['midi'], (message) => { const data = midiBytes(message); if (!data) return; play(data); if (asked) voice.play(data); });

  const withReal = (access, given) => {
    const follow = () => {
      for (const port of given.inputs.values()) port.onmidimessage = ({ data, timeStamp }) => play(data, timeStamp);
      access.outputs = given.outputs.size ? given.outputs : new Map([[output.id, output]]);
    };
    follow();
    given.onstatechange = (event) => { follow(); access.onstatechange?.(event); };
  };
  const request = async (options) => {
    asked = true;
    const access = { inputs: new Map([[input.id, input]]), outputs: new Map([[output.id, output]]), sysexEnabled: Boolean(options?.sysex), onstatechange: null };
    if (real) {
      // The browser may ask the visitor first, and the virtual piano does not wait for the answer.
      const answer = real.call(navigator, options).then((given) => {
        withReal(access, given);
        access.onstatechange?.({ port: input });
      });
      answer.catch((error) => logger.info('virtual_piano.alone', { reason: error?.name }));
    }
    return access;
  };
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: request, configurable: true, writable: true });
  return () => {
    stop();
    voice.close();
    if (before) Object.defineProperty(navigator, 'requestMIDIAccess', before); else delete navigator.requestMIDIAccess;
  };
}
