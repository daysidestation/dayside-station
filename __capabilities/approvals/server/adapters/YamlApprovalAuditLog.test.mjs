import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadYaml } from '#system/utils/FileIO.mjs';
import { ApprovalSteps } from '../application/services/ApprovalSteps.mjs';
import { YamlApprovalAuditLog } from './YamlApprovalAuditLog.mjs';

const at = Date.parse('2026-12-08T02:00:00Z');
const row = { at, verb: 'notify', requestId: 'sample' };
let dir, base, audit;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-test-'));
  base = path.join(dir, '2026-12-07');
  audit = new YamlApprovalAuditLog({ directory: () => dir, timezone: () => 'America/Los_Angeles' });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it('appends to the existing local day and preserves earlier audit fields and extension', async () => {
  fs.writeFileSync(base + '.yaml', '- { verb: raise, detail: { prior: true } }');
  await audit.append({ ...row, validUntil: at + 1000 });
  expect(fs.readdirSync(dir)).toEqual(['2026-12-07.yaml']);
  expect(loadYaml(base)).toEqual([
    { verb: 'raise', detail: { prior: true } },
    { ...row, at: new Date(at).toISOString(), validUntil: new Date(at + 1000).toISOString() },
  ]);
});

it('refuses to replace a non-list audit day and reports failure to approval steps', async () => {
  const damaged = 'events: [{detail: private}]';
  fs.writeFileSync(base + '.yml', damaged);
  await expect(audit.append(row)).rejects.toMatchObject({ code: 'YAML_WRONG_SHAPE' });
  const logger = { error: vi.fn() };
  const steps = new ApprovalSteps({
    audit, logger, clock: { nowMs: () => at },
    store: {}, config: {}, notifier: {}, grants: {}, directory: {}, challenges: {},
  });
  await steps.record('notify', { id: row.requestId });
  expect(logger.error).toHaveBeenCalledWith('approvals.audit-failed', expect.objectContaining({ verb: 'notify' }));
  expect(JSON.stringify(logger.error.mock.calls)).not.toContain('private');
  expect(fs.readFileSync(base + '.yml', 'utf8')).toBe(damaged);
});

it.each(['', 'null', '[null]', 'private: [unfinished'])('leaves an invalid audit file unchanged (%j)', async damaged => {
  fs.writeFileSync(base + '.yml', damaged);
  await expect(audit.append(row)).rejects.toThrow();
  expect(fs.readFileSync(base + '.yml', 'utf8')).toBe(damaged);
});

it('blocks ambiguous, dangling and inaccessible daily files', async () => {
  fs.writeFileSync(base + '.yaml', '[]');
  fs.writeFileSync(base + '.yml', '[]');
  await expect(audit.append(row)).rejects.toThrow();
  expect(fs.readFileSync(base + '.yml', 'utf8')).toBe('[]');
  fs.unlinkSync(base + '.yml');
  fs.symlinkSync('missing', base + '.yml');
  await expect(audit.append(row)).rejects.toMatchObject({ code: 'YAML_DANGLING_LINK' });
  expect(fs.readlinkSync(base + '.yml')).toBe('missing');
  fs.unlinkSync(base + '.yml');
  const read = vi.spyOn(fs, 'readFileSync').mockImplementationOnce(() => {
    throw Object.assign(new Error('read failure'), { code: 'EIO' });
  });
  try { await expect(audit.append(row)).rejects.toMatchObject({ code: 'EIO' }); }
  finally { read.mockRestore(); }
  expect(fs.readFileSync(base + '.yaml', 'utf8')).toBe('[]');
  expect(fs.existsSync(base + '.yml')).toBe(false);
});
