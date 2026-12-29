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
