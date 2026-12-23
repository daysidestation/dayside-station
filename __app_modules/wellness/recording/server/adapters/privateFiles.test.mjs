import { chmodSync, linkSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { readOwnedPrivateFile } from '#system/utils/FileIO.mjs';
import { createRecordingWorkspace } from '../application/RecordingWorkspace.mjs';
import { createRecordingWorkspaceFile, provisionRecordingWorkspaceFile } from './RecordingWorkspaceFile.mjs';

let root;
beforeEach(() => { root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'recording-files-'))); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('reads only a private, unlinked file of the expected size and identity', () => {
  const file = path.join(root, 'state.json');
  writeFileSync(file, 'fixture', { mode: 0o600 });
  const { bytes, identity } = readOwnedPrivateFile(file);
  expect(bytes.toString()).toBe('fixture');
  expect(() => readOwnedPrivateFile(file, { maxBytes: 3 })).toThrow('private file required');
  expect(() => readOwnedPrivateFile('state.json')).toThrow('private file required');

  const link = path.join(root, 'link.json');
  symlinkSync(file, link);
  expect(() => readOwnedPrivateFile(link)).toThrow('private file required');
  const hard = path.join(root, 'hard.json');
  linkSync(file, hard);
  expect(() => readOwnedPrivateFile(file)).toThrow('private file required');
  rmSync(hard);
  chmodSync(file, 0o640);
  expect(() => readOwnedPrivateFile(file)).toThrow('private file required');
  chmodSync(file, 0o600);

  const next = path.join(root, 'next.json');
  writeFileSync(next, 'fixture', { mode: 0o600 });
  renameSync(next, file);
  expect(() => readOwnedPrivateFile(file, { identity })).toThrow('private file required');
});

it('gives a scope to an admin only, for one station and one generation', async () => {
  const open = (name) => {
    const directory = realpathSync(mkdtempSync(path.join(root, name)));
    provisionRecordingWorkspaceFile(directory, { instanceId: name, generation: 'shared' });
    let next = 0;
    return createRecordingWorkspace({ storage: createRecordingWorkspaceFile(directory), newId: () => `next-${next += 1}` });
  };
  const [first, second] = [open('first'), open('second')];
  for (const operator of [undefined, {}, { authenticated: true }, { admin: true }, { authenticated: 'yes', admin: 'yes' }]) {
    expect(() => first.openScope(operator)).toThrow(expect.objectContaining({ code: 'OPERATOR_REQUIRED' }));
  }
  const operator = { authenticated: true, admin: true };
  const scope = first.openScope(operator);
  await expect(second.advanceGeneration(scope)).rejects.toMatchObject({ code: 'OPERATOR_REQUIRED' });
  await expect(first.advanceGeneration({ ...scope })).rejects.toMatchObject({ code: 'OPERATOR_REQUIRED' });
  await expect(first.advanceGeneration(scope)).resolves.toEqual({ generation: 'next-1' });
  await expect(first.advanceGeneration(scope)).rejects.toMatchObject({ code: 'STALE_GENERATION' });

  let signedIn = true;
  const session = first.openScope(operator, { revalidate() { if (!signedIn) throw new Error('Signed out'); } });
  signedIn = false;
  await expect(first.advanceGeneration(session)).rejects.toThrow('Signed out');
});
