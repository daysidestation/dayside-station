// Who answers a remote's transport while an art scene is up: a scene with music
// answers for itself (ArtMode); a still picture is refused here.
import React, { useEffect } from 'react';
import { render, act, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getActionBus, resetActionBus } from '../../../../../__capabilities/screen-host/browser/input/ActionBus.js';
import { ScreenOverlayProvider } from '../../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { ScreenSceneProvider, useScreenScene } from '../../../../../__capabilities/screen-host/browser/providers.mjs';
import { ScreenActionHandler } from './ScreenActionHandler.jsx';

vi.mock('../../../../../__app_modules/media/media-library/browser/menu.mjs', () => ({ default: () => null }));
vi.mock('../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({
  default: React.forwardRef(function MockPlayer(_props, ref) { return <div ref={ref} />; }),
}));

function Scene({ kind }) {
  const { setArtScene } = useScreenScene();
  useEffect(() => { setArtScene({ kind, ready: true }); }, [kind, setArtScene]);
  return null;
}

describe('transport while an art scene is showing', () => {
  let refused;
  beforeEach(() => {
    resetActionBus();
    refused = vi.fn();
    getActionBus().subscribe('command-handler-error', refused);
  });
  afterEach(() => { cleanup(); });
  const pauseOver = (kind) => {
    render(<ScreenSceneProvider><ScreenOverlayProvider><Scene kind={kind} /><ScreenActionHandler /></ScreenOverlayProvider></ScreenSceneProvider>);
    act(() => getActionBus().emit('media:playback', { command: 'pause', commandId: 'c1' }));
  };

  it('leaves the answer to a scene with music', () => {
    pauseOver('active');
    expect(refused).not.toHaveBeenCalled();
  });

  it('hands seeking and Stop to a scene with music', () => {
    pauseOver('active');
    const asked = vi.fn();
    getActionBus().subscribe('media:playback', asked);
    act(() => { getActionBus().emit('media:seek-abs', { value: 30, commandId: 'c2' }); getActionBus().emit('media:playback', { command: 'stop', commandId: 'c3' }); });
    expect(asked).toHaveBeenCalledWith({ command: 'seek-abs', value: 30, commandId: 'c2' });
    expect(refused).not.toHaveBeenCalled();
  });

  it('refuses for a still picture', () => {
    pauseOver('art');
    expect(refused).toHaveBeenCalledWith(expect.objectContaining({ commandId: 'c1', code: 'ART_SCENE_ACTIVE' }));
  });
});
