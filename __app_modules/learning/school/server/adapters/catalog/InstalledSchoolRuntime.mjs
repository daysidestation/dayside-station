/** Overlay only the reserved installed unit; all other School records remain local. */
export function createInstalledSchoolRuntime({ curriculum, bankReader, installed }) {
  if (!installed) return { curriculum, bankReader };
  const unitId = 'starter-count-five';
  const manifestId = 'starter-count-five-media';
  const bankId = 'starter-count-five-bank';
  const overlay = {
    withCurrentCheckpointPolicy: (id, operation) => {
      if (id === unitId) return installed.withCurrentCheckpointPolicy(operation);
      if (typeof curriculum.withCurrentCheckpointPolicy === 'function') return curriculum.withCurrentCheckpointPolicy(id, operation);
      throw new Error('Checkpoint policy is unavailable');
    },
    isRestrictedUnit: id => id === unitId || curriculum.isRestrictedUnit?.(id) === true,
    getUnit: id => id === unitId ? installed.getUnit(id) : curriculum.getUnit(id),
    getManifest: id => id === manifestId ? installed.getManifest(id) : curriculum.getManifest(id),
    async listUnits() {
      const units = (await curriculum.listUnits()).filter(unit => unit.unitId !== unitId);
      const unit = await installed.getUnit(unitId);
      return unit ? [...units, unit] : units;
    },
  };
  return {
    curriculum: new Proxy(curriculum, { get(target, key) {
      if (key in overlay) return overlay[key];
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    } }),
    bankReader: { getBank: id => id === bankId ? installed.getCheckpointBank(id) : bankReader.getBank(id) },
  };
}
