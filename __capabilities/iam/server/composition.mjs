import { createHash } from 'node:crypto';
import { createAdministration as buildAdministration } from './application/Administration.mjs';
import { AccountSessions } from './application/AccountSessions.mjs';

export function createAccountSessions(ports) {
  return new AccountSessions(ports);
}

export function createAdministration(ports) {
  return buildAdministration({
    ...ports,
    hash: value => createHash('sha256').update(JSON.stringify(value)).digest('hex'),
  });
}

export { mountAdministration, bindCatalogDispatch, takeCatalogDispatch } from './api/administration.mjs';
