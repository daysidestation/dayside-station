/**
 * IItemTypeCatalog over the launch capability's consumer registry: an item type
 * is a registered participant consumer whose target matcher claims the target.
 * A consumer that declares no parameter schema has schema version 0 and keeps
 * its parameters as they are.
 */
export class ConsumerRegistryItemTypes {
  constructor({registry}) {
    if (!registry?.resolve || !registry?.get) {
      throw new Error('Consumer registry required');
    }
    this.registry = registry;
  }

  describe(target, action) {
    const consumer = this.registry.resolve({target, action});
    if (!consumer) {
      return null;
    }
    const described = consumer.describe(target);
    const participants = described.participants ?? {
      requirement: described.participantRequirement,
      min: described.minParticipants,
      max: described.maxParticipants,
    };
    return {
      id: consumer.id,
      version: consumer.version,
      schemaVersion: Number.isInteger(consumer.schemaVersion) ? consumer.schemaVersion : 0,
      parameterSchema: described.parameterSchema ?? {},
      participants,
      resumable: described.resumable ?? typeof consumer.findResumable === 'function',
      migrate: (parameters, from) => (typeof consumer.migrate === 'function' ? consumer.migrate(parameters, from) : parameters),
    };
  }

  /**
   * A legacy binding's settings as the type's current parameters (the Phase 8
   * series file's item defaults): re-keyed from people entry ids to refs, then
   * migrated from version 0. Per-person keys that are no ref are dropped. Null
   * for a type that declares no schema, or one not registered.
   */
  legacyParameters({itemType, settings, keyMap}) {
    const consumer = this.registry.get(itemType);
    if (!consumer || !Number.isInteger(consumer.schemaVersion) || consumer.schemaVersion < 1 || typeof consumer.migrate !== 'function') {
      return null;
    }
    const rekeyed = this.rekeyLegacyParameters({itemType, parameters: settings, keyMap});
    const migrated = consumer.migrate({itemType: consumer.id, schemaVersion: 0, item: rekeyed, perParticipant: {}}, 0);
    const refs = new Set(Object.values(keyMap ?? {}));
    const perParticipant = Object.fromEntries(Object.entries(migrated?.perParticipant ?? {}).filter(([key]) => refs.has(key)));
    return {...migrated, itemType: consumer.id, schemaVersion: consumer.schemaVersion, perParticipant};
  }

  rekeyLegacyParameters({itemType, parameters, keyMap}) {
    const consumer = this.registry.get(itemType);
    if (typeof consumer?.remapParticipantKeys !== 'function') {
      return parameters;
    }
    return consumer.remapParticipantKeys({settings: structuredClone(parameters), keyMap: structuredClone(keyMap)});
  }
}
