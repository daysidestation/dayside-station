import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';

vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => {
  const wsService = { subscribe: vi.fn(() => () => {}), onStatusChange: vi.fn(() => () => {}) };
  return { wsService, default: wsService };
});

const { MixerButton } = await import('./MixerButton.jsx');
const { MixProvider } = await import('../runtime/MixProvider.jsx');
const { __resetMixStoreForTests } = await import('../runtime/mixStore.js');
const { __setMixLoggerForTests } = await import('../runtime/mixLog.js');

const DECL = { channels: ['video', 'music'], defaultChannel: 'video', assets: {}, safety: {} };

describe('MixerButton', () => {
  let logger;
  beforeEach(() => {
    __resetMixStoreForTests();
    localStorage.clear();
    logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    __setMixLoggerForTests(logger);
  });
  afterEach(() => cleanup());

  it('is a visible labelled button; one tap opens the mixer on its channel and logs it; closing tells the host', () => {
    const onOpenChange = vi.fn();
    render(<MixProvider app="app-a" declaration={DECL} toast={false}><MixerButton channel="video" onOpenChange={onOpenChange} /></MixProvider>);
    const button = screen.getByRole('button', { name: 'Mixer' });
    expect(screen.queryByTestId('channel-mixer-panel')).toBeNull();
    fireEvent.click(button);
    expect(screen.getByTestId('channel-mixer-panel')).toBeTruthy();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(logger.info).toHaveBeenCalledWith('audio-mix.mixer.opened', { channel: 'video', via: 'button' });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('channel-mixer-panel')).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });
});
