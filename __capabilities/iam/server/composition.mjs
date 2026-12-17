import { AccountSessions } from './application/AccountSessions.mjs';

export function createAccountSessions(ports) {
  return new AccountSessions(ports);
}
export { createAdministration, mountAdministration } from './api/administration.mjs';
