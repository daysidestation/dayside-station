export class ILegacyIdentityImportStore {
  read() { throw new Error('ILegacyIdentityImportStore.read must be implemented'); }
  write(_progress) { throw new Error('ILegacyIdentityImportStore.write must be implemented'); }
  backup(_householdId, _before) { throw new Error('ILegacyIdentityImportStore.backup must be implemented'); }
  digest(_document) { throw new Error('ILegacyIdentityImportStore.digest must be implemented'); }
}
