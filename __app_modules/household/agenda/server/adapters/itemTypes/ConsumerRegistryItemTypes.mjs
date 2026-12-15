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

  rekeyLegacyParameters({itemType, parameters, keyMap}) {
    const consumer = this.registry.get(itemType);
    if (typeof consumer?.remapParticipantKeys !== 'function') {
      return parameters;
    }
    return consumer.remapParticipantKeys({settings: structuredClone(parameters), keyMap: structuredClone(keyMap)});
  }
}
