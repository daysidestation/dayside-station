import { describe, it, expect } from 'vitest';
import { buildCommandEnvelope, validateCommandEnvelope } from '../../../shared/contracts/media/envelopes.mjs';
import { displayParams } from '../../../shared/contracts/media/commands.mjs';
import { AUTOPLAY_ACTIONS, autoplayToAction, parseAutoplayParams } from '#frontend/lib/parseAutoplayParams.js';
import { parseAppInput } from '#frontend/modules/AppContainer/AppContainer.jsx';
import { contentRequiresCamera } from '../../../__backend/src/5_composition/policies/contentRequiresCamera.mjs';

// A game's id holds two colons and two slashes, so any step that splits on the wrong one would change it.
const GAME = 'retroarch:gbc/sample-game-usa-rev-1';
const CONTENT_ID = `app:game/${GAME}`;

describe('a game\'s content id reaches the app unchanged', () => {
  it('as a display command to a screen that is already open', () => {
    const params = displayParams(CONTENT_ID, {});
    expect(params).toEqual({ contentId: CONTENT_ID });

    const envelope = buildCommandEnvelope({ targetDevice: 'sample-tv', command: 'display', params, commandId: 'command-1' });
    expect(validateCommandEnvelope(envelope)).toEqual({ valid: true, errors: [] });
    expect(envelope.params.contentId).toBe(CONTENT_ID);
  });

  it('as the address a closed screen is opened with', () => {
    const query = new URLSearchParams({ display: CONTENT_ID }).toString();
    const autoplay = parseAutoplayParams(query, AUTOPLAY_ACTIONS);
    expect(autoplay).toEqual({ display: { id: CONTENT_ID } });
    expect(autoplayToAction(autoplay)).toEqual({ event: 'display:content', payload: { id: CONTENT_ID } });
  });

  it('as the app and its parameter', () => {
    expect(parseAppInput(CONTENT_ID.slice('app:'.length))).toEqual({ app: 'game', param: GAME });
  });

  it('without asking for the camera', () => {
    expect(contentRequiresCamera({ display: CONTENT_ID })).toBe(false);
  });
});
