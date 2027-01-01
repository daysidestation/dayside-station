import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadYaml } from '#system/utils/FileIO.mjs';
import { GetSpokenClip } from '../application/usecases/GetSpokenClip.mjs';
import { YamlSpeechSpendLedger } from './YamlSpeechSpendLedger.mjs';

const period = { month: '2026-12', day: '2026-12-09' };
const charge = { ...period, usd: 0.025, chars: 3 };
let dir, base, ledger;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'speech-test-'));
  base = path.join(dir, 'spend');
  ledger = new YamlSpeechSpendLedger({ basePath: base });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it('adds to quoted speech totals while retaining earlier days and unknown fields', async () => {
  const earlier = { usd: 0.3, extra: 'earlier' };
  const account = {
    usd: '0.5', chars: '9', lines: '3', region: 'retained',
    days: { '2026-12-08': earlier, [period.day]: { usd: '0.2', chars: '4', lines: '1', custom: [1] } },
  };
  fs.writeFileSync(base + '.yaml', JSON.stringify({ version: 1, months: { [period.month]: { voice: account } } }));
  expect(await ledger.spent('voice', period)).toEqual({ dayUsd: 0.2, monthUsd: 0.5 });
  await ledger.record('voice', charge);
  expect(fs.readdirSync(dir)).toEqual(['spend.yaml']);
  expect(loadYaml(base)).toEqual({
    version: 1, months: { [period.month]: { voice: {
      usd: 0.525, chars: 12, lines: 4, region: 'retained',
      days: { '2026-12-08': earlier, [period.day]: { usd: 0.225, chars: 7, lines: 2, custom: [1] } },
    } } },
  });
  const restarted = new YamlSpeechSpendLedger({ basePath: base });
  expect(await restarted.spent('voice', period)).toEqual({ dayUsd: 0.225, monthUsd: 0.525 });
});

it('blocks new speech on unknown spend and still serves cached clips', async () => {
  const damaged = 'private: { previous: 2 }';
  fs.writeFileSync(base + '.yml', damaged);
  const clip = { audio: new Uint8Array([1]), contentType: 'audio/mpeg' };
  const gateway = { account: 'voice', sourceId: 'fixture', estimateCostUsd: () => 0.01, synthesize: vi.fn(async () => clip) };
  const logger = { error: vi.fn() };
  const service = new GetSpokenClip({
    spendLedger: ledger, periodOf: () => period, gateway, logger, profile: { voice: 'fixture' },
    repository: { find: async (_source, line) => line.text === 'Cached' ? clip : null, save: vi.fn() },
  });
  await expect(service.execute({ text: 'Cached' })).resolves.toMatchObject({ fromCache: true });
  await expect(service.execute({ text: 'New' })).rejects.toThrow('Speech spend could not be checked');
  expect(gateway.synthesize).not.toHaveBeenCalled();
  expect(logger.error).toHaveBeenCalledWith('speech.budget.unreadable', expect.objectContaining({ account: 'voice' }));
  expect(JSON.stringify(logger.error.mock.calls)).not.toContain('private');
  await expect(ledger.record('voice', charge)).rejects.toMatchObject({ code: 'YAML_WRONG_SHAPE' });
  expect(fs.readFileSync(base + '.yml', 'utf8')).toBe(damaged);
});

it('blocks billable synthesis before a linked ledger could lose a charge', async () => {
  const file = base + '.yaml';
  fs.writeFileSync(file + '.data', 'months: {}');
  fs.symlinkSync(file + '.data', file);
  const gateway = { account: 'voice', sourceId: 'fixture', estimateCostUsd: () => 0.01, synthesize: vi.fn() };
  const service = new GetSpokenClip({
    spendLedger: ledger, periodOf: () => period, gateway, logger: { error: vi.fn() }, profile: { voice: 'fixture' },
    repository: { find: async () => null, save: vi.fn() },
  });
  await expect(service.execute({ text: 'New' })).rejects.toThrow('Speech spend could not be checked');
  expect(gateway.synthesize).not.toHaveBeenCalled();
  await expect(ledger.record('voice', charge)).rejects.toMatchObject({ code: 'YAML_LINK' });
  expect(fs.readlinkSync(file)).toBe(file + '.data');
  expect(fs.readFileSync(file + '.data', 'utf8')).toBe('months: {}');
});

it('recognizes an unquoted YAML day without creating a second daily balance', async () => {
  fs.writeFileSync(base + '.yml', 'months: {2026-12: {voice: {usd: 1, days: {2026-12-09: {usd: 1}}}}}');
  expect(await ledger.spent('voice', period)).toEqual({ dayUsd: 1, monthUsd: 1 });
  await ledger.record('voice', charge);
  expect(loadYaml(base).months[period.month].voice.days).toEqual({
    [period.day]: { usd: 1.025, lines: 1, chars: 3 },
  });
});

it.each([
  '', 'null', 'private: [unfinished', '[]', 'months: []', 'months: {2026-12: null}',
  'months: {2026-12: {voice: []}}', 'months: {2026-12: {voice: {usd: 1}}}',
  'months: {2026-12: {voice: {usd: invalid, days: {}}}}',
  'months: {2026-12: {voice: {usd: 0, lines: -1, days: {}}}}',
  'months: {2026-12: {voice: {usd: 0, days: {2026-12-09: null}}}}',
  'months: {2026-12: {voice: {usd: 0, days: {2026-12-09: {usd: 1}}}}}',
  'months: {2026-12: {voice: {usd: 1, days: {2026-12-09: {usd: false}}}}}',
  'months: {2026-12: {voice: {usd: 2, days: {2026-12-09: {usd: 1}, "2026-12-09": {usd: 1}}}}}',
])('refuses invalid spending history and allows retry after repair (%j)', async damaged => {
  fs.writeFileSync(base + '.yml', damaged);
  await expect(ledger.spent('voice', period)).rejects.toThrow();
  await expect(ledger.record('voice', charge)).rejects.toThrow();
  expect(fs.readFileSync(base + '.yml', 'utf8')).toBe(damaged);
  fs.writeFileSync(base + '.yml', 'months: {}');
  await ledger.record('voice', charge);
  expect(await ledger.spent('voice', period)).toEqual({ dayUsd: charge.usd, monthUsd: charge.usd });
});

it('refuses conflicting files, a broken link and a failed ledger read', async () => {
  fs.writeFileSync(base + '.yml', 'months: {}');
  fs.writeFileSync(base + '.yaml', 'months: {}');
  await expect(ledger.spent('voice', period)).rejects.toThrow();
  await expect(ledger.record('voice', charge)).rejects.toThrow();
  fs.unlinkSync(base + '.yaml');
  fs.symlinkSync('missing', base + '.yaml');
  await expect(ledger.record('voice', charge)).rejects.toMatchObject({ code: 'YAML_DANGLING_LINK' });
  fs.unlinkSync(base + '.yaml');
  const read = vi.spyOn(fs, 'readFileSync').mockImplementationOnce(() => {
    throw Object.assign(new Error('read failure'), { code: 'EIO' });
  });
  try { await expect(ledger.record('voice', charge)).rejects.toMatchObject({ code: 'EIO' }); }
  finally { read.mockRestore(); }
  expect(fs.readFileSync(base + '.yml', 'utf8')).toBe('months: {}');
});
