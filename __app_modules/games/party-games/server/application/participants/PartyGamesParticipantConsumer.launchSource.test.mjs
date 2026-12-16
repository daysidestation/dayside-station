import { describe, it, expect } from 'vitest';
import { ParticipantConsumerRegistry } from '../../../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { ResolveLaunchSource } from '../../../../../household/agenda/server/public.mjs';
import { ConsumerRegistryItemTypes } from '../../../../../household/agenda/server/adapters/itemTypes/ConsumerRegistryItemTypes.mjs';
import { PartyGamesParticipantConsumer } from './PartyGamesParticipantConsumer.mjs';
import { PARTY_GAMES_PARTICIPANT_KEY } from '../../../portable/participantConsumer.mjs';

const target = { kind: 'app', appId: 'party-games', definitionId: 'game-a', surfaceId: 'party-games', participantConsumer: {...PARTY_GAMES_PARTICIPANT_KEY.consumer} };
const people = ['user:parent-1', 'user:child-1', 'user:child-2'];

/** An agenda item bound before parameters had a schema: settings keyed by the program's own people ids. */
function entry({ modes = { 'entry-2': 'reader', 'entry-3': 'image' }, standing = people, keyMap = { 'entry-1': 'user:parent-1', 'entry-2': 'user:child-1', 'entry-3': 'user:child-2' }, defaultMode = 'text' } = {}) {
  return {
    householdId: 'home', seriesId: 'series-a', itemId: 'row-a', item: { uid: 'row-a' }, action: 'open',
    standing, presence: { away: [], added: [] }, unnamed: [], audience: { all: true },
    legacyParameters: {
      itemType: {...PARTY_GAMES_PARTICIPANT_KEY.consumer},
      parameters: { schema: 'party-games-participant-setup/v1', autostart: true, charades: { default_clue_mode: defaultMode, clue_modes: modes } },
      keyMap,
    },
    source: { ref: 'agenda:series-a/plans/occ-2030-01-06', label: 'Sun Jan 6' },
    returnTo: { kind: 'content', content_id: 'agenda:series-a/plans/occ-2030-01-06', item_uid: 'row-a' },
    launchable: true,
  };
}

function launchSourceFor(found) {
  const registry = new ParticipantConsumerRegistry();
  registry.register({ consumer: new PartyGamesParticipantConsumer({ definitions: {}, executionPort: {}, manifestStore: {} }) });
  return new ResolveLaunchSource({
    items: { read: async () => found },
    catalog: new ConsumerRegistryItemTypes({ registry }),
    directory: { display: async ({ refs }) => new Map(refs.map((ref) => [ref, { name: ref, avatar: null }])) },
    resolveTarget: async () => structuredClone(target),
    authorize: async () => true,
    logger: { warn() {}, info() {}, debug() {} },
  });
}
const input = { householdId: 'home', occurrenceId: 'series-a/2030-01-06', itemId: 'row-a', action: 'open', viewer: {} };

describe('party games as the first item type of an agenda launch', () => {
  it('a person away (their mode still stored) launches everyone else', async () => {
    // The reader is away: the date's list has no entry for them, but the row keeps their mode.
    const found = entry({ standing: ['user:parent-1', 'user:child-2'], keyMap: { 'entry-1': 'user:parent-1', 'entry-3': 'user:child-2' } });
    const source = await launchSourceFor(found).execute(input);
    expect(source.participants.map((p) => p.ref)).toEqual(['user:parent-1', 'user:child-2']);
    expect(source.parameters.perParticipant).toEqual({ 'user:parent-1': {}, 'user:child-2': { clue_mode: 'image' } });
  });

  it('a stale clue mode launches with the item default mode and is logged as degraded', async () => {
    const warnings = [];
    const registry = new ParticipantConsumerRegistry();
    const consumer = new PartyGamesParticipantConsumer({ definitions: {}, executionPort: {}, manifestStore: {} });
    registry.register({ consumer });
    const found = entry({ modes: { 'entry-2': 'picture', 'entry-3': 'image' }, defaultMode: 'reader' });
    const source = await new ResolveLaunchSource({
      items: { read: async () => found },
      catalog: new ConsumerRegistryItemTypes({ registry }),
      directory: { display: async ({ refs }) => new Map(refs.map((ref) => [ref, { name: ref, avatar: null }])) },
      resolveTarget: async () => structuredClone(target),
      authorize: async () => true,
      logger: { warn: (event, data) => warnings.push([event, data]), info() {}, debug() {} },
    }).execute(input);
    expect(source.participants).toHaveLength(3);
    expect(source.parameters.perParticipant['user:child-1']).toEqual({});
    expect(warnings).toContainEqual(['agenda.launch.parameter_degraded', expect.objectContaining({ field: 'parameters.perParticipant.user:child-1.clue_mode', reason: 'invalid_value' })]);
    // No mode of their own: the game gives that person the item default.
    expect(source.parameters.item.default_clue_mode).toBe('reader');
  });

  it('a person with no mode of their own gets the item default mode', async () => {
    const source = await launchSourceFor(entry({ defaultMode: 'image' })).execute(input);
    expect(source.parameters.item.default_clue_mode).toBe('image');
    expect(source.parameters.perParticipant['user:parent-1']).toEqual({});
    expect(source.parameters.perParticipant['user:child-1']).toEqual({ clue_mode: 'reader' });
  });

  it('a bound item launches with each person\'s clue mode, keyed by participant reference', async () => {
    const registry = new ParticipantConsumerRegistry();
    registry.register({ consumer: new PartyGamesParticipantConsumer({ definitions: {}, executionPort: {}, manifestStore: {} }) });
    const launchSource = new ResolveLaunchSource({
      items: { read: async () => entry() },
      catalog: new ConsumerRegistryItemTypes({ registry }),
      directory: { display: async ({ refs }) => new Map(refs.map((ref) => [ref, { name: ref, avatar: null }])) },
      resolveTarget: async () => structuredClone(target),
      authorize: async () => true,
      logger: { warn() {}, info() {} },
    });
    const source = await launchSource.execute({ householdId: 'home', occurrenceId: 'series-a/2030-01-06', itemId: 'row-a', action: 'open', viewer: {} });
    expect(source.degraded).toEqual([]);
    expect(source.parameters).toEqual({
      itemType: 'party-games', schemaVersion: 1, item: { autostart: true, default_clue_mode: 'text' },
      perParticipant: { 'user:parent-1': {}, 'user:child-1': { clue_mode: 'reader' }, 'user:child-2': { clue_mode: 'image' } },
    });
  });
});
