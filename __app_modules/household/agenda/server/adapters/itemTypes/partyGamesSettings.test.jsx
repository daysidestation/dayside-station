/**
 * The planner's settings for a Party Games row, projected from the series
 * file's item defaults through the REAL Party Games consumer (`settingsOf`,
 * then `remapParticipantKeys` to the people entries), render in the real
 * Charades settings panel as a complete setup: no "Incomplete" alert.
 */
import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { ConsumerRegistryItemTypes } from './ConsumerRegistryItemTypes.mjs';
import { PartyGamesParticipantConsumer } from '../../../../../games/party-games/server/participants.mjs';
import { CharadesParticipantSettings } from '../../../../../games/party-games/browser/participant-settings.mjs';

const consumer = new PartyGamesParticipantConsumer({ definitions: {}, executionPort: {}, manifestStore: {} });
const catalog = new ConsumerRegistryItemTypes({ registry: { resolve: () => null, get: (ref) => (ref?.id === consumer.id ? consumer : null) } });
const itemType = { id: consumer.id, version: consumer.version };
// An item's defaults as the series file holds them: item values, and per-person values keyed by ref.
const parameters = {
  itemType: consumer.id, schemaVersion: consumer.schemaVersion,
  item: { autostart: true, default_clue_mode: 'reader' },
  perParticipant: { 'user:child-1': { clue_mode: 'image' } },
};
const keyMap = { 'user-child-1': 'user:child-1' };
const participants = [{ id: 'user-child-1', display: { name: 'Child One' } }];

describe('a Party Games row\'s projected settings', () => {
  it('carry the settings schema, keyed by the people entries, over an empty setup', () => {
    const settings = catalog.legacySettings({ itemType, parameters, settings: {}, keyMap });
    expect(settings).toEqual({
      schema: 'party-games-participant-setup/v1',
      autostart: true,
      charades: { default_clue_mode: 'reader', clue_modes: { 'user-child-1': 'image' } },
    });
  });

  it('render in the Charades panel as complete: no alert, the values shown', () => {
    const settings = catalog.legacySettings({ itemType, parameters, settings: {}, keyMap });
    render(<MantineProvider><CharadesParticipantSettings settings={settings} participants={participants} onChange={() => {}}/></MantineProvider>);
    expect(screen.queryByText(/incomplete/i)).toBeNull();
    expect(screen.getByLabelText('Default clue mode').value).toBe('reader');
    expect(screen.getByLabelText('Child One clue mode').value).toBe('image');
  });
});
