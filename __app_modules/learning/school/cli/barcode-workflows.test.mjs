// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSchoolBarcodeWorkflows } from './barcode-workflows.mjs';

// No device or network access. Only the local quota and history path run.
const sent = vi.hoisted(() => vi.fn());
vi.mock('#adapters/hardware/laser-printer/LaserPrinterAdapter.mjs', () => ({
  LaserPrinterAdapter: class {
    async ping() { return true; }
    async getStatus() { return { accepting: true }; }
    printPdf = sent;
  },
}));

let stateDir, file, workflows, request;
beforeEach(() => {
  stateDir = fs.mkdtempSync(join(tmpdir(), 'school-print-history-'));
  file = join(stateDir, 'print-log.json');
  sent.mockReset().mockResolvedValue({ printed: true });
  workflows = createSchoolBarcodeWorkflows({});
  request = { stateDir, host: 'example.invalid', print: true, policy: { pagesPerWindow: 5, maxPagesPerJob: 5 },
    pdf: Buffer.from('synthetic'), pageCount: 2, jobName: 'sample' };
});
afterEach(() => fs.rmSync(stateDir, { recursive: true, force: true }));

it('retains previous jobs and counts each appended job toward the same print quota', async () => {
  const job = { at: new Date().toISOString(), pages: 2, extra: 'keep' };
  fs.writeFileSync(file, JSON.stringify([job]), { mode: 0o600 });
  expect(await workflows.maybePhysicallyPrint(request)).toMatchObject({ sent: true, quota: { pagesInWindow: 2 } });
  const after = fs.readFileSync(file, 'utf8');
  expect(JSON.parse(after)).toEqual([job, { at: expect.any(String), pages: 2, jobName: 'sample' }]);
  expect(await workflows.maybePhysicallyPrint(request)).toMatchObject({ sent: false, quota: { pagesInWindow: 4 } });
  expect(sent).toHaveBeenCalledTimes(1);
  expect(fs.readFileSync(file, 'utf8')).toBe(after);
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
});

it('refuses to send or reset quota when the print history cannot be read', async () => {
  for (const source of ['{', '', 'null', '{}', '[null]', '[{"pages":2,"at":"bad"}]',
    '[{"pages":-1,"at":"2026-03-02T00:00:00.000Z"}]']) {
    fs.writeFileSync(file, source);
    expect(await workflows.maybePhysicallyPrint(request)).toMatchObject({ sent: false, reason: expect.stringContaining('print-log.json') });
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
  }
  fs.unlinkSync(file);
  fs.symlinkSync('missing.json', file);
  expect(await workflows.maybePhysicallyPrint(request)).toMatchObject({ sent: false });
  expect(fs.readlinkSync(file)).toBe('missing.json');
  expect(sent).not.toHaveBeenCalled();
});

it('reports a job already sent when the history becomes damaged before append', async () => {
  sent.mockImplementationOnce(async () => {
    fs.writeFileSync(file, '{');
    return { printed: true };
  });
  await expect(workflows.maybePhysicallyPrint(request)).rejects.toThrow(/already sent.*print-log\.json/i);
  expect(sent).toHaveBeenCalledTimes(1);
  expect(fs.readFileSync(file, 'utf8')).toBe('{');
});

it('will not recreate a previously populated print log that disappeared during a send', async () => {
  fs.writeFileSync(file, JSON.stringify([{ at: new Date().toISOString(), pages: 1 }]));
  sent.mockImplementationOnce(async () => { fs.unlinkSync(file); });
  await expect(workflows.maybePhysicallyPrint(request)).rejects.toThrow(/already sent.*print-log\.json/i);
  expect(fs.existsSync(file)).toBe(false);
  expect(sent).toHaveBeenCalledTimes(1);
});

it('starts history only when absent and leaves a dry run free of print side effects', async () => {
  expect(await workflows.maybePhysicallyPrint({ ...request, print: false })).toMatchObject({ attempted: false, sent: false });
  expect(sent).not.toHaveBeenCalled();
  expect(fs.existsSync(file)).toBe(false);
  expect(await workflows.maybePhysicallyPrint(request)).toMatchObject({ sent: true });
  expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual([{ at: expect.any(String), pages: 2, jobName: 'sample' }]);
});
