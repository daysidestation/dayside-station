import { useCallback, useEffect, useRef, useState } from 'react';

const connected = access => [...access.inputs.values()].filter(port => port.state !== 'disconnected');

/**
 * Every MIDI keyboard on this computer, as one. A keyboard plugged in later is picked up by itself.
 * `status`: idle, asking, ready, refused, or unsupported (Safari has no Web MIDI).
 */
export function useMidiKeyboards(onMidi) {
  const [state, setState] = useState({ status: 'idle', names: [] });
  const heard = useRef(onMidi); heard.current = onMidi;
  const access = useRef(null);
  const connect = useCallback(async () => {
    if (access.current) return;
    if (!navigator.requestMIDIAccess) { setState({ status: 'unsupported', names: [] }); return; }
    setState({ status: 'asking', names: [] });
    try {
      const midi = await navigator.requestMIDIAccess();
      access.current = midi;
      const bind = () => {
        const ports = connected(midi);
        for (const port of ports) port.onmidimessage = ({ data }) => heard.current?.(data);
        setState({ status: 'ready', names: ports.map(port => port.name || 'MIDI keyboard') });
      };
      midi.onstatechange = bind;
      bind();
    } catch { setState({ status: 'refused', names: [] }); }
  }, []);
  useEffect(() => () => {
    if (!access.current) return;
    access.current.onstatechange = null;
    for (const port of access.current.inputs.values()) port.onmidimessage = null;
    access.current = null;
  }, []);
  return { ...state, connect };
}
