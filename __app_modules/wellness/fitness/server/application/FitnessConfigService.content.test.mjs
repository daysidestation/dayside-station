import { describe, expect, it } from 'vitest';
import { fitnessSuggestionPolicy, normalizeFitnessConfig } from './FitnessConfigService.mjs';

const settings = { governed_labels: ['KidsFun'], governed_types: ['show'], resumable_labels: ['Long'], music_playlists: [{ id: 1 }] };

describe('the section content settings are read from', () => {
  it.each(['content', 'plex'])('reads %s when it is the only one', (section) => {
    const raw = { [section]: settings };
    expect(normalizeFitnessConfig(raw, 'home')).toMatchObject({ governedLabels: ['KidsFun'], governedTypes: ['show'], musicPlaylists: [{ id: 1 }] });
    expect(fitnessSuggestionPolicy(raw)).toMatchObject({ governedLabels: ['KidsFun'], resumableLabels: ['Long'] });
  });

  it('prefers content over plex, as the Fitness app does', () => {
    expect(normalizeFitnessConfig({ content: settings, plex: { governed_labels: ['Old'] } }, 'home').governedLabels).toEqual(['KidsFun']);
  });
});
