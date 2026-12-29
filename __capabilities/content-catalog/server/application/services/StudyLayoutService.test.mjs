import { test, expect } from 'vitest';
import { StudyLayoutService } from './StudyLayoutService.mjs';
import { DataServiceStudyLayoutRepository } from '../../adapters/persistence/DataServiceStudyLayoutRepository.mjs';

test('isolates revisions and requires explicit reset to repair invalid data', () => {
  const store = new Map();
  const repo = new DataServiceStudyLayoutRepository({ user: {
    readStrictEntry: (path, key) => ({ found: store.has(key + path), value: store.get(key + path) }),
    writeAtomic: (path, value, key) => Boolean(store.set(key + path, value)),
  } });
  const alice = { owner: 'a', storageKey: 'one', household: 'home' };
  const bob = { owner: 'b', storageKey: 'two', household: 'home' };
  const service = new StudyLayoutService(repo, layout => ({ ok: layout?.version === 1, layout }));
  const { revision } = service.read(alice);
  const request = { revision, layout: { version: 1 } };
  expect(service.save(alice, { revision, layout: {} })).toEqual({ outcome: 'invalid_layout' });
  expect(service.save(alice, request).outcome).toBe('saved');
  expect(service.save(alice, request)).toEqual({ outcome: 'conflict' });
  expect(service.save(bob, request)).toEqual({ outcome: 'conflict' });
  expect(service.read(bob).layout).toBeNull();
  expect(service.read({ ...alice, household: 'other' }).layout).toBeNull();
  repo.write(alice, {});
  const invalid = service.read(alice);
  expect(invalid.status).toBe('invalid');
  expect(service.save(alice, { ...request, revision: invalid.revision })).toEqual({ outcome: 'conflict' });
  expect(service.save(alice, { revision: invalid.revision, useDefault: true }).layout.status).toBe('default');
});
