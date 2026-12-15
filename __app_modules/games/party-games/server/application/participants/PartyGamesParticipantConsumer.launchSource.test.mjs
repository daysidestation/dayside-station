import { describe, it, expect } from 'vitest';
import { ParticipantConsumerRegistry } from '../../../../../../__capabilities/content-catalog/server/participant-launch.mjs';
import { ResolveLaunchSource } from '../../../../../household/agenda/server/public.mjs';
import { ConsumerRegistryItemTypes } from '../../../../../household/agenda/server/adapters/itemTypes/ConsumerRegistryItemTypes.mjs';
import { PartyGamesParticipantConsumer } from './PartyGamesParticipantConsumer.mjs';

const target = { kind: 'app', appId: 'party-games', definitionId: 'game-a', surfaceId: 'party-games', participantConsumer: { id: 'party-games', version: 1 } };
const people = ['user:parent-1', 'user:child-1', 'user:child-2'];

/** An agenda item bound before parameters had a schema: settings keyed by the program's own people ids. */
function entry() {
  return {
    householdId: 'home', seriesId: 'series-a', itemId: 'row-a', item: { uid: 'row-a' }, action: 'open',
    standing: people, presence: { away: [], added: [] }, unnamed: [], audience: { all: true },
    legacyParameters: {
      itemType: { id: 'party-games', version: 1 },
      parameters: { schema: 'party-games-participant-setup/v1', autostart: true, charades: { default_clue_mode: 'text', clue_modes: { 'entry-2': 'reader', 'entry-3': 'image' } } },
      keyMap: { 'entry-1': 'user:parent-1', 'entry-2': 'user:child-1', 'entry-3': 'user:child-2' },
    },
    source: { ref: 'agenda:series-a/plans/occ-2030-01-06', label: 'Sun Jan 6' },
    returnTo: { kind: 'content', content_id: 'agenda:series-a/plans/occ-2030-01-06', item_uid: 'row-a' },
    launchable: true,
  };
}

describe('party games as the first item type of an agenda launch', () => {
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
      itemType: 'party-games', schemaVersion: 1, item: { autostart: true },
      perParticipant: { 'user:parent-1': { clue_mode: 'text' }, 'user:child-1': { clue_mode: 'reader' }, 'user:child-2': { clue_mode: 'image' } },
    });
  });
});
