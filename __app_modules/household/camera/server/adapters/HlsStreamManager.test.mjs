// @vitest-environment node
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { HlsStreamManager } from './HlsStreamManager.mjs';

describe('HlsStreamManager', () => {
  it('fails the request, not the process, when ffmpeg cannot start', async () => {
    const spawn = () => {
      const proc = new EventEmitter();
      proc.stderr = new EventEmitter();
      proc.kill = () => {};
      setImmediate(() => proc.emit('error', new Error('spawn ffmpeg ENOENT')));
      return proc;
    };
    const manager = new HlsStreamManager({ spawn, logger: {} });
    await expect(manager.ensureStream('spawn-failure', 'rtsp://camera.invalid/x')).rejects.toThrow(/ENOENT/);
    expect(manager.isActive('spawn-failure')).toBe(false);
  });
});
