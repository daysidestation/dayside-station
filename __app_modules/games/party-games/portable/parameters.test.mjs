import { describe, expect, it } from 'vitest';
import { migrateParameters, parametersOf, settingsOf } from './parameters.mjs';

const settings = () => ({
  schema: 'party-games-participant-setup/v1', autostart: false,
  charades: { default_clue_mode: 'reader', clue_modes: { 'user:a': 'image', 'user:b': 'text' } },
});

describe('settingsOf: the settings document parameters are', () => {
  it('names its schema over a document that has none (a row the planner just gave the item type)', () => {
    expect(settingsOf({ parameters: { item: { autostart: true }, perParticipant: {} }, settings: {} }))
      .toEqual({ schema: 'party-games-participant-setup/v1', autostart: true, charades: { clue_modes: {} } });
  });

  it('is the inverse of parametersOf, keeping what else the document holds', () => {
    expect(settingsOf({ parameters: parametersOf(settings()), settings: settings() })).toEqual(settings());
  });

  it('migrates back to the parameters it was written from', () => {
    const parameters = { itemType: 'party-games', schemaVersion: 1, item: { autostart: true, default_clue_mode: 'image' }, perParticipant: { 'user:a': { clue_mode: 'reader' } } };
    const written = settingsOf({ parameters, settings: settings() });
    expect(migrateParameters({ item: written, perParticipant: {} }, 0)).toEqual(parameters);
    expect(written.schema).toBe('party-games-participant-setup/v1');
  });

  it('leaves out an item value the parameters leave out, and every person they do not name', () => {
    const written = settingsOf({ parameters: { item: {}, perParticipant: {} }, settings: settings() });
    expect(written).toEqual({ schema: 'party-games-participant-setup/v1', charades: { clue_modes: {} } });
  });
});
