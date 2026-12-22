/** Signs a removed person out everywhere and retires their password and any unused invitation. */
export function createEndMemberAccess({ accounts, sessions }) {
  return username => {
    accounts.removeCredentials(username);
    for (const { id, username: owner, accountId, householdId } of sessions.list()) {
      if (owner === username) sessions.revoke(accountId ? { sid: id, accountId, householdId } : id);
    }
  };
}
