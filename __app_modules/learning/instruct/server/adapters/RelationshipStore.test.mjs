import { it, expect, vi } from 'vitest';
import { RelationshipStore } from './RelationshipStore.mjs';

it('only treats absent relationships as empty and never repairs unreadable state', async () => {
  const io = { readTextFromPath: vi.fn(), writeFileAtomic: vi.fn() };
  const store = new RelationshipStore({ path: 'fixture', io });
  for (const code of ['ENOENT', 'EACCES']) {
    io.readTextFromPath.mockImplementationOnce(() => { throw Object.assign(new Error(), { code }); });
    if (code === 'ENOENT') expect(await store.read()).toEqual({ revision: 0, grants: [] });
    else await expect(store.read()).rejects.toMatchObject({ name: 'InfrastructureError' });
  }
  for (const raw of ['{', '{}', '{"revision":1,"grants":[{}]}']) {
    io.readTextFromPath.mockReturnValueOnce(raw);
    await expect(store.read()).rejects.toMatchObject({ name: 'InfrastructureError' });
  }
  io.readTextFromPath.mockReturnValueOnce('{"revision":2,"grants":[]}');
  expect(await store.read()).toEqual({ revision: 2, grants: [] });
  expect(io.writeFileAtomic).not.toHaveBeenCalled();
});

it('never replaces corrupt, absent, unreadable, denied or stale permissions when retiring readers', async () => {
  const io = { readTextFromPath: vi.fn(), writeFileAtomic: vi.fn() };
  const release = vi.fn();
  const store = new RelationshipStore({ path: 'fixture', io, lock: async () => ({ release }) });
  const committed = vi.fn();
  const write = (permit = true) => store.compareAndSwap(1, { revision: 2, grants: [] }, committed, async () => permit);
  io.readTextFromPath.mockReturnValueOnce('{');
  await expect(write()).rejects.toMatchObject({ name: 'InfrastructureError' });
  for (const code of ['ENOENT', 'EACCES']) {
    io.readTextFromPath.mockImplementationOnce(() => { throw Object.assign(new Error(), { code }); });
    if (code === 'ENOENT') expect(await write()).toBe(false);
    else await expect(write()).rejects.toMatchObject({ name: 'InfrastructureError' });
  }
  io.readTextFromPath.mockReturnValueOnce('{"revision":3,"grants":[]}');
  expect(await write()).toBe(false);
  io.readTextFromPath.mockReturnValue('{"revision":1,"grants":[]}');
  expect(await write(false)).toBe('denied');
  expect(io.writeFileAtomic).not.toHaveBeenCalled();
  expect(committed).not.toHaveBeenCalled();
  expect(await write()).toBe(true);
  expect(committed).toHaveBeenCalledTimes(1);
  expect(io.writeFileAtomic).toHaveBeenCalledWith('fixture', '{"revision":2,"grants":[]}', { preserveMode: true });
  expect(release).toHaveBeenCalledTimes(6);
});
