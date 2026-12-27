import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { resolveDashboard } from '../../../application/health/dashboardConfig.mjs';
import { YamlHealthDatastore } from './YamlHealthDatastore.mjs';

it('round trips the personal YAML and requires a confirmed atomic write', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-store-'));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataService = new DataService({ configService: { getDataDir: () => root } });
  const store = new YamlHealthDatastore({ dataService });
  const write = vi.spyOn(dataService.user, 'writeAtomic');
  const marker = { version: 1, useDefault: true };
  const save = () => store.replaceDashboard('alice', 'absent', marker, resolveDashboard);
  write.mockReturnValueOnce(false);
  expect(save).toThrow(expect.objectContaining({ status: 503 }));
  const saved = save();
  expect(write).toHaveBeenCalledWith('health/dashboard', marker, 'alice');
  expect(store.loadDashboard('alice')).toEqual({ found: true, value: marker });
  expect(resolveDashboard(store.loadDashboard('alice'))).toEqual(saved);
  expect(save).toThrow(expect.objectContaining({ status: 409 }));
  expect(write).toHaveBeenCalledTimes(2);
});
