import { describe, it, expect } from 'vitest';
import {
  legacyRulesPeople, launchesDefinition, mergeLegacyParameters, createLegacyPeopleItemTypes, legacyPresentationPaths,
} from './legacyRulesPeople.mjs';

const rules = () => ({
  artifact: { kind: 'gaming-rules', version: 1, id: 'game-a' },
  rule_module: { id: 'ruleset-a', version: 1 },
  launch: { autostart: true, participants: ['parent-1', 'child-1'] },
  presentation: { image_participants: ['child-1'], reader_participants: ['parent-1', 'guest:guest-1'], layout: 'grid' },
  rounds: 2,
});

describe('legacyRulesPeople', () => {
  it('reads each listed person as a participant ref with their clue mode, and strips only launch.*', () => {
    const result = legacyRulesPeople({ definitionId: 'game-a', rules: rules() });
    expect(result.perParticipant).toEqual({
      'user:child-1': { clue_mode: 'image' },
      'user:parent-1': { clue_mode: 'reader' },
      'guest:guest-1': { clue_mode: 'reader' },
    });
    expect(result.stripped).toEqual({
      artifact: { kind: 'gaming-rules', version: 1, id: 'game-a' },
      rule_module: { id: 'ruleset-a', version: 1 },
      presentation: { image_participants: ['child-1'], reader_participants: ['parent-1', 'guest:guest-1'], layout: 'grid' },
      rounds: 2,
    });
  });

  it('keeps the presentation lists, which the game lobby still reads', () => {
    const { stripped } = legacyRulesPeople({ definitionId: 'game-a', rules: rules() });
    expect(stripped.presentation).toEqual(rules().presentation);
  });

  it('keeps what else the launch block holds, and drops it when it ends up empty', () => {
    const document = { ...rules(), launch: { participants: ['parent-1'], mode: 'x' }, presentation: { image_participants: [] } };
    const { stripped, perParticipant } = legacyRulesPeople({ definitionId: 'game-a', rules: document });
    expect(stripped.launch).toEqual({ mode: 'x' });
    expect(stripped.presentation).toEqual({ image_participants: [] });
    expect(perParticipant).toEqual({});
    expect(legacyRulesPeople({ definitionId: 'game-a', rules: { launch: { autostart: true }, rounds: 1 } }).stripped).toEqual({ rounds: 1 });
  });

  it('with no launch.* the rules are their own stripped form, so the file is left alone', () => {
    const { stripped } = legacyRulesPeople({ definitionId: 'game-a', rules: rules() });
    const again = legacyRulesPeople({ definitionId: 'game-a', rules: stripped });
    expect(again.stripped).toEqual(stripped);
    expect(again.perParticipant).toEqual(legacyRulesPeople({ definitionId: 'game-a', rules: rules() }).perParticipant);
  });

  it('is null for rules that name nobody', () => {
    expect(legacyRulesPeople({ definitionId: 'game-a', rules: { rounds: 2, presentation: { layout: 'grid' } } })).toBeNull();
  });

  it('refuses a malformed people block', () => {
    expect(() => legacyRulesPeople({ definitionId: 'game-a', rules: { presentation: { image_participants: 'child-1' } } }))
      .toThrow(expect.objectContaining({ code: 'invalid_document', field: 'presentation.image_participants' }));
    expect(() => legacyRulesPeople({ definitionId: 'game-a', rules: { presentation: { image_participants: ['a'], reader_participants: ['a'] } } }))
      .toThrow(expect.objectContaining({ code: 'invalid_document' }));
    expect(() => legacyRulesPeople({ definitionId: 'game-a', rules: { launch: { participants: ['../x'] } } }))
      .toThrow(expect.objectContaining({ code: 'invalid_document', field: 'launch.participants.0' }));
    expect(() => legacyRulesPeople({ definitionId: 'game-a', rules: null })).toThrow(expect.objectContaining({ code: 'invalid_document' }));
  });
});

describe('launchesDefinition', () => {
  it('matches an item whose input or action opens exactly that definition', () => {
    expect(launchesDefinition({ input: 'app:party-games/game-a', action: 'Open' }, 'game-a')).toBe(true);
    expect(launchesDefinition({ open: 'app:party-games/game-a' }, 'game-a')).toBe(true);
    expect(launchesDefinition({ input: 'app:party-games/game-b' }, 'game-a')).toBe(false);
    expect(launchesDefinition({ input: 'app:party-games/game-a-2' }, 'game-a')).toBe(false);
    expect(launchesDefinition({ input: 'app:other/game-a' }, 'game-a')).toBe(false);
    expect(launchesDefinition(null, 'game-a')).toBe(false);
  });
});

describe('mergeLegacyParameters', () => {
  const settings = () => ({ schema: 'party-games-participant-setup/v1', autostart: true, charades: { default_clue_mode: 'text', clue_modes: { 'user-parent-1': 'text' } } });

  it('adds clue modes only where the settings have none', () => {
    const merged = mergeLegacyParameters(settings(), { 'user-parent-1': { clue_mode: 'reader' }, 'user-child-1': { clue_mode: 'image' } });
    expect(merged.charades.clue_modes).toEqual({ 'user-parent-1': 'text', 'user-child-1': 'image' });
    expect(merged.charades.default_clue_mode).toBe('text');
  });

  it('creates the clue-mode block on settings that have none, and changes nothing with nothing to add', () => {
    expect(mergeLegacyParameters({}, { 'user-child-1': { clue_mode: 'image' } })).toEqual({ charades: { clue_modes: { 'user-child-1': 'image' } } });
    expect(mergeLegacyParameters(settings(), {})).toEqual(settings());
    expect(mergeLegacyParameters(settings(), { 'user-parent-1': { clue_mode: 'image' } })).toEqual(settings());
  });

  it('refuses an unknown mode or malformed settings', () => {
    expect(() => mergeLegacyParameters(settings(), { a: { clue_mode: 'loud' } })).toThrow(expect.objectContaining({ code: 'invalid_document' }));
    expect(() => mergeLegacyParameters({ charades: { clue_modes: [] } }, { a: { clue_mode: 'image' } })).toThrow(expect.objectContaining({ code: 'invalid_document' }));
  });

  it('as the item-type port, leaves another item type’s parameters alone', () => {
    const port = createLegacyPeopleItemTypes();
    expect(port.mergeLegacyParameters({ itemType: { id: 'other', version: 1 }, parameters: {}, perParticipant: { a: { clue_mode: 'image' } } })).toEqual({});
    expect(port.mergeLegacyParameters({ itemType: { id: 'party-games', version: 1 }, parameters: {}, perParticipant: { a: { clue_mode: 'image' } } }))
      .toEqual({ charades: { clue_modes: { a: 'image' } } });
    expect(port.legacyDefinitionPeople({ definitionId: 'game-a', document: rules() }).perParticipant['user:child-1']).toEqual({ clue_mode: 'image' });
  });
});

describe('legacyPresentationPaths', () => {
  it('names the clue-mode lists a rules document still carries, and nothing else', () => {
    expect(legacyPresentationPaths({ definitionId: 'game-a', document: { presentation: { image_participants: ['child-1'], reader_participants: [], other: 1 } } }))
      .toEqual([['presentation', 'image_participants'], ['presentation', 'reader_participants']]);
    expect(legacyPresentationPaths({ definitionId: 'game-a', document: { rounds: 2 } })).toEqual([]);
    expect(legacyPresentationPaths({ definitionId: 'game-a', document: { presentation: { other: 1 } } })).toEqual([]);
  });
  it('refuses a malformed document', () => {
    expect(() => legacyPresentationPaths({ definitionId: 'game-a', document: { presentation: [] } })).toThrow(expect.objectContaining({ code: 'invalid_document' }));
    expect(() => legacyPresentationPaths({ definitionId: 'game-a', document: null })).toThrow(expect.objectContaining({ code: 'invalid_document' }));
  });
  it('is offered on the housekeeping port', () => {
    expect(createLegacyPeopleItemTypes().legacyPresentationPaths({ definitionId: 'game-a', document: { presentation: { reader_participants: ['x'] } } }))
      .toEqual([['presentation', 'reader_participants']]);
  });
});
