import { describe, expect, it } from 'vitest';
import { ItemTypeRegistry } from './ItemTypeRegistry.mjs';

function consumer(version, appId) {
  return {
    id: 'item-type-a', version,
    targets: [{ action: 'open', kind: 'app', appId }],
    describe: () => ({ participantRequirement: 'optional', minParticipants: 0, maxParticipants: 9, selectorSupport: ['all'] }),
    prepareSetup: async () => null,
    begin: async () => null,
  };
}

describe('ItemTypeRegistry.current', () => {
  it('is the highest version registered to launch; a retained-only version never is', () => {
    const registry = new ItemTypeRegistry();
    expect(registry.current('item-type-a')).toBeNull();
    registry.register({ consumer: consumer(1, 'app-one') });
    registry.register({ consumer: consumer(2, 'app-two') });
    registry.register({ consumer: consumer(3, 'app-three'), retainedOnly: true });
    expect(registry.current('item-type-a')).toMatchObject({ id: 'item-type-a', version: 2 });
    expect(registry.current('item-type-b')).toBeNull();
  });
});
