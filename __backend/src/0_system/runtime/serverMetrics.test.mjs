import fs from 'node:fs';
import { expect, it, vi } from 'vitest';
import { serverMetrics } from './serverMetrics.mjs';

const system = {
  platform: () => 'linux',
  networkInterfaces: () => ({ a: [
    { address: '127.0.0.1', family: 'IPv4', internal: true },
    ...Array.from({length: 6}, (_, i) => ({ family:'IPv4', address:'192.0.2.' + i, mac:'secret' })),
  ] }),
};
const fixture = {
  system, container: true, mode: 'test',
  statfs: async () => ({ bsize:4096, blocks:1048576, bfree:262144 }),
};
it('measures visible Linux resources without loopback traffic or identifiers', async () => {
  const files = {
    '/proc/net/dev': 'lo: 100 0 0 0 0 0 0 0 100 0 0 0 0 0 0 0\neth0: 12 0 0 0 0 0 0 0 21 0 0 0 0 0 0 0\neth1: 20 0 0 0 0 0 0 0 40 0 0 0 0 0 0 0\n',
    '/sys/fs/cgroup/memory.current': '1048576',
    '/sys/fs/cgroup/memory.max': '2147483648',
    '/sys/fs/cgroup/cpu.max': '150000 100000',
    '/sys/class/drm/card0/device/product_name': 'Example GPU',
    '/sys/class/drm/card0/device/gpu_busy_percent': '0\n',
  };
  const read = vi.fn(async path => files[path]);
  const result = await serverMetrics({ ...fixture, read });
  expect(result).toMatchObject({
    ipv4:'192.0.2.0, 192.0.2.1, 192.0.2.2, 192.0.2.3', traffic:'32 B RX · 61 B TX',
    current:'1 MiB', limit:'2 GiB', quota:'1.5 CPUs', gpu:'Example GPU', gpuBusy:'0%',
    disk:'3 GiB used of 4 GiB', runtime:'Container', mode:'test',
  });
  expect(JSON.stringify(result)).not.toContain('secret');
  for (const [, limit] of read.mock.calls) expect(limit).toBeLessThanOrEqual(65536);
});
it('omits denied, invalid and unavailable readings', async () => {
  const read = async path => {
    if (path.endsWith('gpu_busy_percent')) return '101';
    if (path.endsWith('memory.max')) return 'max';
    if (path.endsWith('cpu.max')) return '100 0';
    if (path.endsWith('memory.current')) return '-1';
    if (path.endsWith('net/dev')) return 'eth0: 123';
    throw new Error('/secret/path');
  };
  const denied = () => { throw new Error('/secret/path'); };
  const result = await serverMetrics({ ...fixture, read, statfs: denied, mode: 'secret', system:{ ...system, networkInterfaces: denied } });
  expect(result).toEqual({runtime:'Container'});
});
it('skips Linux counters on other systems', async () => {
  const read = vi.fn();
  const result = await serverMetrics({ ...fixture, read, container:false, system:{ ...system, platform: () => 'darwin' } });
  expect(result.runtime).toBe('Native');
  expect(read).not.toHaveBeenCalled();
});

it('includes interfaces after a short kernel read ending at a line boundary', async () => {
  const first = 'eth0: 12 0 0 0 0 0 0 0 21 0 0 0 0 0 0 0\n';
  const second = 'eth1: 20 0 0 0 0 0 0 0 40 0 0 0 0 0 0 0\n';
  const open = vi.spyOn(fs.promises, 'open').mockImplementation(async path => {
    if (path !== '/proc/net/dev') throw new Error('No counter');
    return {
      read: async (buffer, offset, length, position) => {
        const row = position === 0 ? first : position === first.length ? second : '';
        return { bytesRead: buffer.write(row, offset, length) };
      },
      close: async () => {},
    };
  });
  try {
    expect((await serverMetrics(fixture)).traffic).toBe('32 B RX · 61 B TX');
  } finally {
    open.mockRestore();
  }
});

it('omits totals when the network read reaches its byte cap at a line boundary', async () => {
  const row = 'é: 12 0 0 0 0 0 0 0 21 0 0 0 0 0 0 0\n';
  const read = async (path, limit) => path === '/proc/net/dev'
    ? ' '.repeat(limit - Buffer.byteLength(row)) + row : undefined;
  expect((await serverMetrics({ ...fixture, read })).traffic).toBeUndefined();
});
