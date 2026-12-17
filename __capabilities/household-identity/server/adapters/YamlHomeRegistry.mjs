const path = 'auth/home-registry';
const schema = 'dayside-homes/v1';

export class YamlHomeRegistry {
  constructor({ dataService, validId }) {
    this.system = dataService.system;
    this.validId = validId;
  }

  read() {
    const { found, value } = this.system.readStrictEntry(path);
    if (!found) return null;
    if (value?.schema !== schema || !Number.isSafeInteger(value.revision) || value.revision < 1
        || !Array.isArray(value.homes) || !value.homes.every(home =>
          this.validId(home?.householdId) && typeof home.primary === 'boolean'
          && Array.isArray(home.personIds) && home.personIds.every(this.validId))) {
      throw new Error('Invalid home registry');
    }
    return value;
  }

  write(document, expectedRevision) {
    if ((this.read()?.revision ?? 0) !== expectedRevision) throw new Error('Stale home registry');
    if (!this.system.writeAtomic(path, { schema, ...document })) throw new Error('Home registry write failed');
  }
}
