import os from 'node:os';
import { isIPv4 } from 'node:net';
import { getFilesystemStats, readTextPrefixAsync } from '#system/utils/FileIO.mjs';
import { isContainerRuntime } from './runtimeEnvironment.mjs';

export function optional(read) {
  try { return read(); } catch { return undefined; }
}

export function bytes(value) {
  if (!Number.isFinite(value) || value < 0) return;
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  return `${Number(value.toFixed(1))} ${units[i]}`;
}

function traffic(text) {
  if (!text || Buffer.byteLength(text) >= 65536 || !text.endsWith('\n')) return;
  let rx = 0, tx = 0, found = false;
  for (const line of text.split('\n')) {
    const [name, counters] = line.split(':');
    if (counters == null || name.trim() === 'lo') continue;
    const fields = counters.trim().split(/\s+/);
    if (fields.length !== 16 || !fields.every(v => /^\d+$/.test(v))) return;
    rx += Number(fields[0]);
    tx += Number(fields[8]);
    found = true;
  }
  if (found && Number.isSafeInteger(rx) && Number.isSafeInteger(tx)) return `${bytes(rx)} RX · ${bytes(tx)} TX`;
}

// Only fixed kernel files in the current namespace. Missing counters are normal.
export async function serverMetrics({
  system = os, statfs = getFilesystemStats, read = readTextPrefixAsync,
  container = isContainerRuntime(), mode = process.env.NODE_ENV,
} = {}) {
  const result = { runtime: container ? 'Container' : 'Native' };
  if (['development', 'production', 'test'].includes(mode)) result.mode = mode;
  const addresses = optional(() => Object.values(system.networkInterfaces()).flat()
    .filter(n => !n.internal && isIPv4(n.address) && !n.address.startsWith('127.'))
    .map(n => n.address).slice(0, 4));
  if (addresses?.length) result.ipv4 = addresses.join(', ');
  try {
    const { blocks, bfree, bsize } = await statfs('/');
    if ([blocks, bfree, bsize].every(Number.isSafeInteger) && blocks > 0 && bsize > 0 && bfree >= 0 && bfree <= blocks) {
      result.disk = `${bytes((blocks - bfree) * bsize)} used of ${bytes(blocks * bsize)}`;
    }
  } catch { /* The runtime can deny filesystem statistics. */ }
  if (system.platform() !== 'linux') return result;

  async function counter(path, size = 128) {
    try { return await read(path, size); } catch { return undefined; }
  }
  const gpu = '/sys/class/drm/card0/device';
  const cgroup = file => container ? counter('/sys/fs/cgroup/' + file) : undefined;
  const [network, model, busy, current, limit, cpu] = await Promise.all([
    counter('/proc/net/dev', 65536), counter(gpu + '/product_name'), counter(gpu + '/gpu_busy_percent'),
    cgroup('memory.current'), cgroup('memory.max'), cgroup('cpu.max'),
  ]);
  const totals = traffic(network);
  if (totals) result.traffic = totals;
  if (/^[\w .()+-]{1,100}$/.test(model?.trim() || '')) result.gpu = model.trim();
  if (/^\d{1,3}$/.test(busy?.trim()) && Number(busy) <= 100) result.gpuBusy = Number(busy) + '%';
  for (const [key, raw] of Object.entries({ current, limit })) {
    if (/^\d+$/.test(raw?.trim()) && Number.isSafeInteger(Number(raw))) result[key] = bytes(Number(raw));
  }
  const match = cpu?.trim().match(/^([1-9]\d{0,14})\s+([1-9]\d{0,14})$/);
  if (match) result.quota = Number(match[1]) / Number(match[2]) + ' CPUs';
  return result;
}
