export class DataServiceFinanceLayoutRepository {
  constructor(dataService) {
    this.user = dataService?.user;
  }

  read({ storageKey, household }) {
    return this.user.readStrictEntry(`finance/${household}/dashboard`, storageKey);
  }

  write({ storageKey, household }, value) {
    return this.user.writeAtomic(`finance/${household}/dashboard`, value, storageKey);
  }
}
