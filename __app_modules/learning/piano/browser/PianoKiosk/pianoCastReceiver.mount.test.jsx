/** The mounted PianoCastReceiver drives the real PianoMix media level from a phone's volume command. */
import React from 'react';
import { render, act } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../../../../../frontend/src/lib/logging/Logger.js', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { default: () => ({ child: () => log }) };
});
vi.mock('../../../../../__capabilities/screen-host/browser/publishers.mjs', () => ({ DeviceStatePublisher: () => null, useActivityPublisher: () => {} }));
vi.mock('./PianoMidiContext.jsx', () => ({ usePianoMidi: () => ({ outputConnected: false, sendControlChange: () => false }) }));
vi.mock('./bridgeAudioVolume.js', () => ({ checkBridgeMediaVolume: async () => ({ available: false }) }));

import { wsService } from '../../../../../frontend/src/services/WebSocketService.js';
import { buildCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import { SCREEN_COMMAND_TOPIC } from '@shared-contracts/media/topics.mjs';
import { PianoMixProvider } from './PianoMixContext.jsx';
import { usePianoMix } from './usePianoMix.js';
import { PianoCastReceiver } from './pianoCastReceiver.jsx';

let level;
function Probe() { level = usePianoMix().mediaLevel; return null; }

describe('PianoCastReceiver mounted in PianoMixProvider', () => {
  afterEach(() => vi.restoreAllMocks());
  it('a phone volume of 30 sets the kiosk media level to 0.3 and acks ok', () => {
    vi.spyOn(wsService, 'connect').mockImplementation(() => {});
    const send = vi.spyOn(wsService, 'send').mockImplementation(() => true);
    const { unmount } = render(<PianoMixProvider><PianoCastReceiver deviceId="piano-tab" /><Probe /></PianoMixProvider>);
    act(() => {
      wsService._dispatch({ timestamp: Date.now(), ...buildCommandEnvelope({ targetDevice: 'piano-tab', command: 'config', commandId: 'm1', params: { setting: 'volume', value: 30 } }), topic: SCREEN_COMMAND_TOPIC('piano-tab') });
    });
    expect(level).toBe(0.3);
    expect(send.mock.calls.map(([f]) => f).filter((f) => f?.topic === 'device-ack')).toEqual([expect.objectContaining({ commandId: 'm1', ok: true })]);
    unmount();
  });
  it('mounts nothing without a deviceId', () => {
    const send = vi.spyOn(wsService, 'send').mockImplementation(() => true);
    const { unmount } = render(<PianoMixProvider><PianoCastReceiver deviceId={null} /></PianoMixProvider>);
    expect(send.mock.calls.map(([f]) => f).filter((f) => String(f?.topic).startsWith('command-handler-presence'))).toEqual([]);
    unmount();
  });
});
