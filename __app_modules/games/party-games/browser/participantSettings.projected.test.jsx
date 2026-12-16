/**
 * A planner row's settings, projected from a series' item defaults through the
 * REAL Party Games consumer as a host does it (`settingsOf`, then
 * `remapParticipantKeys` back to the people entries), render in the real
 * Charades settings panel as a complete setup: no "Incomplete" alert.
 * (Moved from the agenda tree, 2026-12-16: it tests Party Games' own code.)
 */
import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { PartyGamesParticipantConsumer } from '../server/participants.mjs';
import { CharadesParticipantSettings } from './participant-settings.mjs';

const consumer = new PartyGamesParticipantConsumer({ definitions: {}, executionPort: {}, manifestStore: {} });
// An item's defaults as a series holds them: item values, and per-person values keyed by ref.
const parameters = {
  itemType: consumer.id, schemaVersion: consumer.schemaVersion,
  item: { autostart: true, default_clue_mode: 'reader' },
  perParticipant: { 'user:child-1': { clue_mode: 'image' } },
};
const keyMap = { 'user-child-1': 'user:child-1' };
const participants = [{ id: 'user-child-1', display: { name: 'Child One' } }];

/** What a host projects: the consumer's settings, keyed back from refs to the people entries. */
function projectedSettings() {
  const written = consumer.settingsOf({ parameters: structuredClone(parameters), settings: {} });
  const entryOf = Object.fromEntries(Object.entries(keyMap).map(([entryId, ref]) => [ref, entryId]));
  const back = Object.fromEntries(Object.keys(parameters.perParticipant).map((ref) => [ref, entryOf[ref] ?? null]));
  return consumer.remapParticipantKeys({ settings: written, keyMap: back });
}

describe('a Party Games row\'s projected settings', () => {
  it('carry the settings schema, keyed by the people entries, over an empty setup', () => {
    expect(projectedSettings()).toEqual({
      schema: 'party-games-participant-setup/v1',
      autostart: true,
      charades: { default_clue_mode: 'reader', clue_modes: { 'user-child-1': 'image' } },
    });
  });

  it('render in the Charades panel as complete: no alert, the values shown', () => {
    const settings = projectedSettings();
    render(<MantineProvider><CharadesParticipantSettings settings={settings} participants={participants} onChange={() => {}}/></MantineProvider>);
    expect(screen.queryByText(/incomplete/i)).toBeNull();
    expect(screen.getByLabelText('Default clue mode').value).toBe('reader');
    expect(screen.getByLabelText('Child One clue mode').value).toBe('image');
  });
});
