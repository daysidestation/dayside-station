import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render } from '@testing-library/react';
import { ScreenVolumeContext } from '../../../frontend/src/lib/volume/ScreenVolumeContext.js';
import { PortalInputBridge } from './PortalInputBridge.jsx';

function renderBridge({ step = vi.fn(), stepSize = 0.1 } = {}) {
  const value = {
    master: 0.5,
    effectiveMaster: 0.5,
    muted: false,
    setMaster: vi.fn(),
    step,
    toggleMute: vi.fn(),
    stepSize,
  };
  const utils = render(
    <ScreenVolumeContext.Provider value={value}>
      <PortalInputBridge />
    </ScreenVolumeContext.Provider>
  );
  return { ...utils, step };
}

function installPortal(deviceId = 'portal') {
  const volume = new Set(), keyboard = new Set();
  const subscribe = (set) => (cb) => { set.add(cb); return () => set.delete(cb); };
  window.daylight = { deviceId, portal: { subscribeVolume: subscribe(volume), subscribeKeyboard: subscribe(keyboard) } };
  return { volume, keyboard };
}

describe('PortalInputBridge', () => {
  afterEach(() => { delete window.daylight; document.body.innerHTML = ''; });

  it('steps the volume once per press and edits focused text, with no callbacks after unmount', () => {
    const { volume, keyboard } = installPortal();
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    for (let i = 0; i < 2; i++) {
      const { unmount, step } = renderBridge();
      for (const cb of volume) cb({ code: 'VolumeDown', action: 'down' });
      for (const cb of volume) cb({ code: 'VolumeDown', action: 'up' });
      for (const cb of keyboard) cb({ type: 'keyboard', key: 'a', code: 'KeyA', action: 'down' });
      expect(step).toHaveBeenCalledExactlyOnceWith(-0.1);
      expect(field.value).toBe('a'.repeat(i + 1));
      unmount();
      expect(volume.size + keyboard.size).toBe(0);
    }
  });

  it('steps up by the screen step size', () => {
    const { volume } = installPortal();
    const { step } = renderBridge({ stepSize: 0.05 });
    for (const cb of volume) cb({ code: 'VolumeUp', action: 'down' });
    expect(step).toHaveBeenCalledExactlyOnceWith(0.05);
  });

  it('stays inert on any other device', () => {
    const { volume, keyboard } = installPortal('yellow-room-tablet');
    renderBridge();
    expect(volume.size + keyboard.size).toBe(0);
  });

  it('renders nothing and does not throw outside the Dayside Station shell', () => {
    const { container } = renderBridge();
    expect(container.innerHTML).toBe('');
  });
});
