import React from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCommandEnvelope, validateCommandEnvelope } from '../../../shared/contracts/media/envelopes.mjs';
import { displayParams } from '../../../shared/contracts/media/commands.mjs';
import { SCREEN_COMMAND_TOPIC } from '../../../shared/contracts/media/topics.mjs';
import { AUTOPLAY_ACTIONS, autoplayToAction, parseAutoplayParams } from '#frontend/lib/parseAutoplayParams.js';
import { wsService } from '#frontend/services/WebSocketService.js';
import { ScreenActionHandler } from '#frontend/composition/screens/actions/ScreenActionHandler.jsx';
import { getActionBus, resetActionBus } from '../../../__capabilities/screen-host/browser/input/ActionBus.js';
import { ScreenOverlayProvider } from '../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { useScreenCommands } from '../../../__capabilities/screen-host/browser/commands/useScreenCommands.js';
import { contentRequiresCamera } from '../../../__backend/src/5_composition/policies/contentRequiresCamera.mjs';

const DEVICE = 'sample-tv';
const GAME = 'retroarch:gbc/sample-game-usa-rev-1';
// Two colons and two slashes, so any step that splits on the wrong one would change it.
const CONTENT_ID = `app:game/${GAME}`;

vi.mock('../../../__app_modules/media/media-library/browser/menu.mjs', () => ({ default: () => null }));
vi.mock('../../../__capabilities/playback/browser/player/Player.jsx', () => ({ default: () => null }));

// A stand-in for the app registered as `game`: it shows the parameter it was given.
vi.mock('../../../frontend/src/lib/appRegistry.js', async (importOriginal) => {
  const registry = await importOriginal();
  const game = { label: 'Game', param: { name: 'game' }, component: async () => ({ default: ({ game: id }) => <span data-testid="game">{id}</span> }) };
  return { ...registry, getApp: (id) => (id === 'game' ? game : registry.getApp(id)) };
});
vi.mock('../../../shared/registration/generated/catalog.mjs', async (importOriginal) => {
  const catalog = await importOriginal();
  const game = { launch: { key: 'game', modes: ['remote'], requires: [], optional: [] } };
  return { ...catalog, capabilities: { ...catalog.capabilities, game } };
});

function Screen() {
  useScreenCommands({ commands: true, guardrails: { device: DEVICE } }, getActionBus(), 'sample-screen');
  return <ScreenOverlayProvider><ScreenActionHandler /></ScreenOverlayProvider>;
}

describe('a game\'s content id reaches the app unchanged', () => {
  beforeEach(() => {
    resetActionBus();
    vi.spyOn(wsService, 'connect').mockImplementation(() => {});
    vi.spyOn(wsService, 'send').mockImplementation(() => true);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('from a display command to a screen that is already open', async () => {
    const envelope = buildCommandEnvelope({ targetDevice: DEVICE, command: 'display', params: displayParams(CONTENT_ID, {}), commandId: 'command-1' });
    expect(envelope.params).toEqual({ contentId: CONTENT_ID });
    expect(validateCommandEnvelope(envelope)).toEqual({ valid: true, errors: [] });

    const view = render(<Screen />);
    await act(async () => { wsService._dispatch({ ...envelope, topic: SCREEN_COMMAND_TOPIC(DEVICE), timestamp: Date.now() }); });
    expect((await view.findByTestId('game')).textContent).toBe(GAME);
  });

  it('from the address a closed screen is opened with', async () => {
    const query = new URLSearchParams({ display: CONTENT_ID }).toString();
    const { event, payload } = autoplayToAction(parseAutoplayParams(query, AUTOPLAY_ACTIONS));
    expect({ event, payload }).toEqual({ event: 'display:content', payload: { id: CONTENT_ID } });

    const view = render(<Screen />);
    await act(async () => { getActionBus().emit(event, payload); });
    expect((await view.findByTestId('game')).textContent).toBe(GAME);
  });

  it('without asking for the camera', () => {
    expect(contentRequiresCamera({ display: CONTENT_ID })).toBe(false);
  });
});
