import { tmpdir } from 'node:os';
import { createTempDir, deleteDir } from '#system/utils/FileIO.mjs';
import { expect, it, vi } from 'vitest';
import { wireInstructRouter } from './instruct.mjs';

// The station's boot wires Instruct through this. A failure must not stop the
// server: School, Piano and Fitness start after it.
it('logs a failure to compose Instruct and answers no router', () => {
  const logger = { error: vi.fn() };
  const scopedAuth = { catalog: { action: () => null, registerAction: () => { throw new Error('catalog closed'); } } };
  expect(wireInstructRouter(() => ({ scopedAuth, householdId: 'sample' }), logger)).toBeNull();
  expect(logger.error).toHaveBeenCalledExactlyOnceWith('instruct.wiring-failed', { error: 'catalog closed' });
});

it('logs a failure while gathering what Instruct needs', () => {
  const logger = { error: vi.fn() };
  expect(wireInstructRouter(() => { throw new Error('no session path'); }, logger)).toBeNull();
  expect(logger.error).toHaveBeenCalledExactlyOnceWith('instruct.wiring-failed', { error: 'no session path' });
});

it('answers the router when Instruct composes', async ({ onTestFinished }) => {
  const directory = await createTempDir(tmpdir() + '/sample-instruct-wiring-');
  onTestFinished(() => deleteDir(directory));
  const logger = { error: vi.fn() };
  const router = wireInstructRouter(() => ({ householdId: 'sample', schedule: () => () => {},
    sessionPath: directory + '/sessions.json' }), logger);
  expect(router).toBeTypeOf('function');
  expect(logger.error).not.toHaveBeenCalled();
});
