import { expect, it } from 'vitest';
import { changeResourceSession, confirmPublicOwner, confirmScopedOwner, confirmedStorageOwner } from './resourceSession.js';

it('isolates persisted preferences by confirmed household and account, excluding credentials and session IDs', () => {
  const confirm = household => confirmPublicOwner({ sub: 'a' }, household, 'browser', true);
  confirm('one');
  const first = confirmedStorageOwner();
  expect(first).toBeTruthy();
  changeResourceSession();
  expect(confirmedStorageOwner()).toBeNull();
  confirm('one');
  expect(confirmedStorageOwner()).toBe(first);
  confirm('two');
  expect(confirmedStorageOwner()).not.toBe(first);
  confirmPublicOwner(null, 'one', 'scoped', false);
  expect(confirmedStorageOwner()).toBeNull();
  confirmScopedOwner(JSON.stringify(['one', 'account', 'person', 'secret']));
  expect(confirmedStorageOwner()).toBeTruthy();
  expect(confirmedStorageOwner()).not.toContain('secret');
  confirmScopedOwner(null);
  expect(confirmedStorageOwner()).toBeNull();
});
