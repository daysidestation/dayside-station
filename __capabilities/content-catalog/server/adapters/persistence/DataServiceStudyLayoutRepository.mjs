export class DataServiceStudyLayoutRepository {
  constructor(dataService) {
    this.user = dataService?.user;
  }

  read({ storageKey, household }) {
    return this.user.readStrictEntry(`study/${household}/dashboard`, storageKey);
  }

  write({ storageKey, household }, value) {
    return this.user.writeAtomic(`study/${household}/dashboard`, value, storageKey);
  }
}
