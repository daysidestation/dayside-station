import { describe, it, expect, vi } from 'vitest';
import { AdbAdapter } from './AdbAdapter.mjs';

/** A runner whose `adb start-server` succeeds, leaving the stub to script device commands. */
const withServer = (stub) => (command, options) => (
  command === 'adb start-server' ? Promise.resolve({ stdout: '', stderr: '' }) : stub(command, options)
);
const quietLogger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

function fixture(execCommand) {
  const logger = {
    debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(),
  };
  const adapter = new AdbAdapter({ host: '10.20.30.12' }, { logger, execCommand: withServer(execCommand) });
  return { adapter, logger };
}

describe('AdbAdapter shell recovery', () => {
  it('treats a cold-daemon miss as a recoverable transition, not an error', async () => {
    const execCommand = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('device not found'), { code: 1 }))
      .mockResolvedValueOnce({ stdout: 'connected', stderr: '' })
      .mockResolvedValueOnce({ stdout: 'ok', stderr: '' })
      .mockResolvedValueOnce({ stdout: '321', stderr: '' });
    const { adapter, logger } = fixture(execCommand);

    await expect(adapter.shell('pidof com.retroarch.aarch64')).resolves.toMatchObject({
      ok: true, output: '321',
    });
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      'adb.shell.recovered',
      expect.objectContaining({ serial: '10.20.30.12:5555' }),
    );
  });

  it('shellArgv passes the script as one argv element, with no host shell', async () => {
    const execFileCommand = vi.fn()
      .mockResolvedValueOnce({ stdout: '', stderr: '' }) // start-server
      .mockResolvedValueOnce({ stdout: 'x\n', stderr: '' });
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const adapter = new AdbAdapter({ host: '10.20.30.12' }, { logger, execFileCommand });
    const script = "cat '/c/Mega Man'\\''s $HOME.cfg'";

    await expect(adapter.shellArgv(script)).resolves.toMatchObject({ ok: true, output: 'x' });
    expect(execFileCommand).toHaveBeenCalledWith('adb', ['-s', '10.20.30.12:5555', 'shell', script], expect.any(Object));
  });

  it('still records a genuine shell failure as an error', async () => {
    const execCommand = vi.fn().mockRejectedValueOnce(new Error('permission denied'));
    const { adapter, logger } = fixture(execCommand);

    await expect(adapter.shell('cat /protected')).resolves.toMatchObject({ ok: false });
    expect(logger.error).toHaveBeenCalledWith(
      'adb.exec.error',
      expect.objectContaining({ error: 'permission denied' }),
    );
  });
});

describe('AdbAdapter while a device is away', () => {
  const away = () => Object.assign(new Error("Command failed: adb -s 10.20.30.12:5555 shell echo ok\nadb: device '10.20.30.12:5555' not found\n"), { code: 1 });

  it('logs one error, hourly warnings, and one info when the device answers again', async () => {
    let now = 0;
    const execCommand = vi.fn(async (cmd) => {
      if (cmd.startsWith('adb connect')) return { stdout: 'failed to connect', stderr: '' };
      if (execCommand.back) return { stdout: 'ok', stderr: '' };
      throw away();
    });
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const adapter = new AdbAdapter({ host: '10.20.30.12' }, { logger, execCommand: withServer(execCommand), now: () => now });

    for (let i = 0; i < 300; i++) { now = i * 16_000; await adapter.shell('pidof x'); } // 80 min of polls
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls.filter(([e]) => e === 'adb.connect.verifyFailed')).toHaveLength(1);
    expect(logger.warn.mock.calls.filter(([e]) => e === 'adb.device.stillUnreachable')).toHaveLength(1);

    execCommand.back = true;
    now += 16_000;
    await expect(adapter.shell('pidof x')).resolves.toMatchObject({ ok: true });
    expect(logger.info).toHaveBeenCalledWith('adb.device.reachable', expect.objectContaining({ serial: '10.20.30.12:5555' }));

    execCommand.back = false;
    await adapter.shell('pidof x');
    expect(logger.error).toHaveBeenCalledTimes(2); // a new absence is news again
  });
});

describe('AdbAdapter server start', () => {
  const ok = { stdout: 'ok', stderr: '' };

  it('starts the server once, before either of two concurrent commands, across adapters', async () => {
    const calls = [];
    let release;
    const execCommand = vi.fn((command) => {
      calls.push(command);
      if (command !== 'adb start-server') return Promise.resolve(ok);
      return new Promise((resolve) => { release = () => resolve(ok); });
    });
    const one = new AdbAdapter({ host: '10.20.30.12' }, { logger: quietLogger(), execCommand });
    const two = new AdbAdapter({ host: '10.20.30.13' }, { logger: quietLogger(), execCommand });

    const both = Promise.all([one.shell('a'), two.shell('b')]);
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toEqual(['adb start-server']);

    release();
    await both;
    await one.shell('c');
    expect(calls.filter((c) => c === 'adb start-server')).toHaveLength(1);
    expect(calls).toHaveLength(4);
  });

  it('bounds the start by the command timeout, runs the command anyway when it fails, and tries again', async () => {
    let starts = 0;
    const execCommand = vi.fn(async (command) => {
      if (command !== 'adb start-server') return ok;
      starts += 1;
      if (starts === 1) throw new Error('Command failed: adb start-server');
      return ok;
    });
    const logger = quietLogger();
    const adapter = new AdbAdapter({ host: '10.20.30.12' }, { logger, execCommand });

    await expect(adapter.shell('a')).resolves.toMatchObject({ ok: true });
    await adapter.shell('b');
    await adapter.shell('c');

    expect(starts).toBe(2);
    expect(execCommand).toHaveBeenCalledWith('adb start-server', { timeout: 10_000 });
    expect(logger.warn).toHaveBeenCalledWith('adb.server.startFailed', { error: 'Command failed: adb start-server' });
  });
});
