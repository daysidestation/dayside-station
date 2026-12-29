import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// SD08.2: the revision is a fingerprint of owner, household and stored value, so it means the same in every
// process. A save refused as stale here is refused by another process too. This does not claim more: the
// comparison and the write are one turn of ONE process, so two processes inside that window can still both save.
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const scope = { owner: 'sam', storageKey: 'sam', household: 'home' };
const custom = home => ({ version: 1, home, tabs: [{ id: home, label: home, fit: true,
  tiles: { savings: { type: 'savings' } }, rows: [{ tiles: ['savings'] }] }] });

const WRITER = `
  import readline from 'node:readline';
  const [dataDir, serviceName, servicePath, repositoryName, repositoryPath] = process.argv.slice(1);
  const { DataService } = await import('#adapters/persistence/files/DataService.mjs');
  const Service = (await import(servicePath))[serviceName];
  const Repository = (await import(repositoryPath))[repositoryName];
  const data = new DataService({ configService: { getDataDir: () => dataDir, getHeadOfHousehold: () => 'sam' } });
  const service = new Service(new Repository(data), layout => ({ ok: layout?.version === 1, layout }));
  for await (const line of readline.createInterface({ input: process.stdin })) {
    const [method, ...args] = JSON.parse(line);
    process.stdout.write(JSON.stringify(service[method](...args)) + '\\n');
  }
`;

let dir;
let writers;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-two-processes-')); writers = []; });
afterEach(() => {
  for (const child of writers) child.kill('SIGKILL');
  fs.rmSync(dir, { recursive: true, force: true });
});

function writer(modules) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', WRITER, dir, ...modules], { cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit'] });
  writers.push(child);
  const waiting = [];
  let text = '';
  child.stdout.on('data', (chunk) => {
    text += chunk;
    for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n')) {
      waiting.shift().resolve(JSON.parse(text.slice(0, end)));
      text = text.slice(end + 1);
    }
  });
  child.once('exit', code => { for (const { reject } of waiting) reject(new Error(`writer exited with ${code}`)); });
  return (...call) => new Promise((resolve, reject) => {
    waiting.push({ resolve, reject });
    child.stdin.write(`${JSON.stringify(call)}\n`);
  });
}

const FINANCE = path.join(ROOT, '__app_modules/money/finance/server');
const STUDY = path.join(ROOT, '__capabilities/content-catalog/server');

describe.each([
  ['Finance', 'finance', ['FinanceLayoutService', `${FINANCE}/application/FinanceLayoutService.mjs`,
    'DataServiceFinanceLayoutRepository', `${FINANCE}/adapters/persistence/DataServiceFinanceLayoutRepository.mjs`]],
  ['Study', 'study', ['StudyLayoutService', `${STUDY}/application/services/StudyLayoutService.mjs`,
    'DataServiceStudyLayoutRepository', `${STUDY}/adapters/persistence/DataServiceStudyLayoutRepository.mjs`]],
])('SD08.2: two processes edit one %s layout', (_name, folder, modules) => {
  it('gives both the same revision, saves the first and refuses the second until it reads again', async () => {
    const [first, second] = [writer(modules), writer(modules)];
    const [a, b] = await Promise.all([first('read', scope), second('read', scope)]);
    expect(a.status).toBe('default');
    expect(b.revision).toBe(a.revision);

    expect(await first('save', scope, { revision: a.revision, layout: custom('first') })).toMatchObject({ outcome: 'saved' });
    expect(await second('save', scope, { revision: b.revision, layout: custom('second') })).toEqual({ outcome: 'conflict' });
    expect(await second('save', scope, { revision: b.revision, useDefault: true })).toEqual({ outcome: 'conflict' });

    const fresh = await second('read', scope);
    expect(fresh.layout.home).toBe('first');
    expect(await second('save', scope, { revision: fresh.revision, layout: custom('second') })).toMatchObject({ outcome: 'saved' });
    expect((await first('read', scope)).layout.home).toBe('second');
  }, 30_000);

  it('leaves one whole document when both save at the same moment', async () => {
    const [first, second] = [writer(modules), writer(modules)];
    const { revision } = await first('read', scope);
    await second('read', scope);
    const outcomes = await Promise.all([
      first('save', scope, { revision, layout: custom('first') }), second('save', scope, { revision, layout: custom('second') }),
    ]);
    const saved = ['first', 'second'].filter((_name, index) => outcomes[index].outcome === 'saved');
    expect(saved.length).toBeGreaterThanOrEqual(1);
    const kept = await first('read', scope);
    expect(kept.status).toBe('custom');
    expect(saved).toContain(kept.layout.home);
    const files = fs.readdirSync(path.join(dir, 'users', 'sam', folder, 'home'));
    expect(files).toEqual(['dashboard.yml']);
  }, 30_000);
});
