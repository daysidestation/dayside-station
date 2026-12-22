/** What Members does to a person's sign-in when their place in the household changes. */
export function createMemberAccess({ accounts, sessions }) {
  /** Signs the person out everywhere. A session carries the roles it was created with. */
  const endSessions = username => {
    for (const { id, username: owner, accountId, householdId } of sessions.list()) {
      if (owner === username) sessions.revoke(accountId ? { sid: id, accountId, householdId } : id);
    }
  };
  /** Also retires their password and any unused invitation. */
  const endAccess = username => {
    accounts.removeCredentials(username);
    endSessions(username);
  };
  return { endSessions, endAccess };
}
