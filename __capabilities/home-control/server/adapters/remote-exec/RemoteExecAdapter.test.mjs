// @vitest-environment node
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal();
  const exec = (command, callback) => callback(new Error(`Command failed: ${command}`));
  return { ...actual, exec, default: { ...actual.default, exec } };
});

const { RemoteExecAdapter } = await import('./RemoteExecAdapter.mjs');

describe('RemoteExecAdapter failures', () => {
  it('logs the detail and returns none of it', async () => {
    const logger = { info: vi.fn(), debug: vi.fn(), error: vi.fn() };
    const adapter = new RemoteExecAdapter({ host: 'host.invalid', user: 'someuser', privateKey: '/keys/private',
      knownHostsPath: path.join(os.tmpdir(), `known-hosts-${process.pid}`) }, { logger });
    const result = await adapter.execute('true');
    expect(result).toMatchObject({ ok: false, error: 'Remote command failed' });
    expect(logger.error).toHaveBeenCalledWith('remote-exec.failed', expect.objectContaining({ error: expect.stringContaining('/keys/private') }));
  });
});
