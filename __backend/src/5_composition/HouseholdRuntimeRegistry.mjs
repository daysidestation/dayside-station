import { EntityNotFoundError } from '#domains/core/errors/index.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

export class HouseholdRuntimeRegistry {
  #runtimes = new Map();
  #factories;
  #householdExists;

  constructor({ householdExists, factories }) {
    this.#householdExists = householdExists;
    this.#factories = new Map(Object.entries(factories));
  }

  async forHousehold(householdId, surfaceId) {
    if (!isAccessIdentifier(householdId) || !this.#householdExists(householdId)) {
      throw new EntityNotFoundError('Household', 'unresolved');
    }
    const factory = this.#factories.get(surfaceId);
    if (!factory || (factory.householdId != null && factory.householdId !== householdId)) {
      throw this.#unavailable();
    }

    const key = JSON.stringify([householdId, surfaceId]);
    if (!this.#runtimes.has(key)) {
      const pending = Promise.resolve().then(async () => {
        const runtime = await factory.create({ householdId });
        if (!runtime) throw this.#unavailable();
        return runtime;
      }).catch(cause => {
        this.#runtimes.delete(key);
        throw this.#unavailable(cause);
      });
      this.#runtimes.set(key, pending);
    }
    return this.#runtimes.get(key);
  }

  #unavailable(cause) {
    return new InfrastructureError('Household runtime unavailable', { code: 'household_runtime_unavailable', cause });
  }
}
