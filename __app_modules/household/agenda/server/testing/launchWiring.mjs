/**
 * Test wiring for the one launch path: builds the agenda provider and the item
 * type catalog from the arguments older tests already have (a consumer
 * registry, a people directory, a target resolver), the way composition does.
 */
import { AgendaParticipantContextProvider } from '../application/AgendaParticipantContextProvider.mjs';
import { ResolveLaunchSource } from '../application/usecases/ResolveLaunchSource.mjs';
import { WrittenListItems } from '../application/launchEntries.mjs';
import { ConsumerRegistryItemTypes } from '../adapters/itemTypes/ConsumerRegistryItemTypes.mjs';
import { PeopleDirectoryParticipants } from '../adapters/launchSource/PeopleDirectoryParticipants.mjs';

const nobody = { resolve: async () => null };

/**
 * An item type catalog over `resolve({target, action})`, which answers
 * `{id, version}` for a target an item type claims (with participants) and null
 * otherwise. The answer is given an optional 1–128 participant description.
 */
export function itemTypesOf(resolve) {
  const registry = {
    resolve(input) {
      const found = resolve(input);
      if (!found) return null;
      return {
        describe: () => ({ participantRequirement: 'optional', minParticipants: 1, maxParticipants: 128 }),
        ...found,
      };
    },
    get: () => null,
  };
  return new ConsumerRegistryItemTypes({ registry });
}

/** The launch source and provider over a real consumer registry. */
export function agendaLaunchWiring({
  repository = {}, store = {}, codec = {}, registry, resolveTarget,
  directory = nobody, authorize = async () => true, programs = null, logger = { warn() {}, info() {} }, onLaunched = null,
}) {
  const people = typeof directory?.resolve === 'function' ? directory : nobody;
  const catalog = new ConsumerRegistryItemTypes({ registry });
  const launchSource = new ResolveLaunchSource({
    // A test that only checks drafts has no repository to read lists from.
    items: repository?.readPlan ? new WrittenListItems({ repository, programs }) : { read: async () => null },
    catalog,
    directory: new PeopleDirectoryParticipants({ directory: people }),
    resolveTarget,
    authorize,
    logger,
  });
  const provider = new AgendaParticipantContextProvider({
    repository, store, codec, authorize, launchSource, directory: people, onLaunched,
  });
  return { provider, launchSource, catalog };
}
