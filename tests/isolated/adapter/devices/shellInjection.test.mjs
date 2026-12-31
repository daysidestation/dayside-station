// Device names and volume levels arrive from request paths and end up in a
// shell on a remote host. No SSH runs here: child_process is faked, and the
// script it would have sent is read back (and, where marked, run by a local
// bash against a stub `wpctl` in a temp directory).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const sent = vi.hoisted(() => []);
const realExec = vi.hoisted(() => ({}));
vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal();
  realExec.execFileSync = actual.execFileSync;
  const exec = (command, callback) => { sent.push(command); callback(null, { stdout: '', stderr: '' }); };
  return { ...actual, exec, default: { ...actual.default, exec } };
});

const { RemoteExecAdapter } = await import('../../../../__capabilities/home-control/server/adapters/remote-exec/RemoteExecAdapter.mjs');
const { SshOsAdapter } = await import('#adapters/devices/SshOsAdapter.mjs');

const logger = { info() {}, debug() {}, warn() {}, error() {} };

describe('RemoteExecAdapter.setAudioDevice', () => {
  let dir;
  let adapter;

  beforeEach(() => {
    sent.length = 0;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-exec-'));
    fs.writeFileSync(path.join(dir, 'wpctl'), [
      '#!/bin/bash',
      'if [ "$1" = status ]; then printf \'%s\\n\' " │      46. KC\'s Speaker (USB) [vol: 0.40]" " │      47. HDMI [vol: 0.40]"; fi',
      `if [ "$1" = set-default ]; then echo "$2" > '${path.join(dir, 'chosen')}'; fi`,
    ].join('\n'), { mode: 0o755 });
    adapter = new RemoteExecAdapter({ host: 'fake.invalid', user: 'fake', privateKey: '/fake/key',
      knownHostsPath: path.join(dir, 'known_hosts') }, { logger });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const runSent = () => {
    const script = Buffer.from(sent.at(-1).match(/echo (\S+) \| base64 -d/)[1], 'base64').toString();
    realExec.execFileSync('bash', ['-c', script], { cwd: dir, env: { PATH: `${dir}:${process.env.PATH}`, LANG: 'en_US.UTF-8' } });
  };

  it('never lets the device name run as shell', async () => {
    const marker = path.join(dir, 'injected');
    for (const device of [`'; touch ${marker}; '`, `'$(touch ${marker})'`, `x' | touch ${marker} #`, `\`touch ${marker}\``]) {
      await adapter.setAudioDevice(device);
      runSent();
      expect(fs.existsSync(marker), device).toBe(false);
    }
  });

  it('still selects a device whose name has spaces, quotes and brackets', async () => {
    await expect(adapter.setAudioDevice("KC's Speaker (USB)")).resolves.toMatchObject({ ok: true });
    runSent();
    expect(fs.readFileSync(path.join(dir, 'chosen'), 'utf8').trim()).toBe('46');
  });

  it('refuses an empty name or control characters without sending anything', async () => {
    for (const device of ['', '  ', 'a\nb', 'a\0b', undefined, 'x'.repeat(201)]) {
      await expect(adapter.setAudioDevice(device)).resolves.toMatchObject({ ok: false, error: 'Invalid audio device' });
    }
    expect(sent).toEqual([]);
  });
});

describe('SshOsAdapter command templates', () => {
  const remoteExec = { execute: vi.fn(async () => ({ ok: true, output: [] })) };
  const adapter = new SshOsAdapter({ host: 'fake.invalid', user: 'fake',
    commands: { volume: 'amixer set Master {level}%', audio_device: 'pactl set-default-sink {device}' } }, { remoteExec, logger });
  beforeEach(() => remoteExec.execute.mockClear());

  it('refuses a device name that is more than a sink name', async () => {
    for (const device of ['x; id', '$(id)', '`id`', 'a b', 'a|b', 'a&b', 'a\nid', '-h', '', "a'b", undefined]) {
      await expect(adapter.setAudioDevice(device), String(device)).resolves.toMatchObject({ ok: false, error: 'Invalid audio device' });
    }
    expect(remoteExec.execute).not.toHaveBeenCalled();
  });

  it('refuses a level that is not a number', async () => {
    for (const level of ['$(id)', '50; id', '+', '', null, undefined, NaN]) {
      await expect(adapter.setVolume(level), String(level)).resolves.toMatchObject({ ok: false });
    }
    expect(remoteExec.execute).not.toHaveBeenCalled();
  });

  it('sends ordinary sink names and levels unchanged', async () => {
    await adapter.setAudioDevice('alsa_output.usb-Fake_DAC-00.analog-stereo');
    await adapter.setAudioDevice('@DEFAULT_SINK@');
    await adapter.setVolume(40);
    await adapter.setVolume('55');
    expect(remoteExec.execute.mock.calls.map(([command]) => command)).toEqual([
      'pactl set-default-sink alsa_output.usb-Fake_DAC-00.analog-stereo',
      'pactl set-default-sink @DEFAULT_SINK@',
      'amixer set Master 40%',
      'amixer set Master 55%',
    ]);
  });
});
