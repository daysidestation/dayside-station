import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { createSpeechModule } from './server/composition.mjs';

const path = '/api/v1/speech/clip', line = { text: 'All done today!' };
const logger = { debug() {}, info() {}, warn() {}, error() {} };
let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'speech-contract-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const mounted = async generateSpeechBuffer => routerFixture({ owner: '__capabilities/speech', count: 2, owned: row => row.surfaceId === 'http.speech',
  mount: app => app.use('/api/v1/speech', createSpeechModule({ config: { provider: 'openai', voice: 'nova' }, clipRoot: root, spendPath: join(root, 'spend'), logger,
    openaiSpeechClient: { isConfigured: () => true, generateSpeechBuffer } }).router) });

it('buys and serves a spoken line only for a caller holding the household grant', async () => {
  const make = vi.fn(async () => Buffer.from([1, 2, 3]));
  const { as, grant, valid, compiled, state } = await mounted(make);
  const member = as('member');
  await as(null).get(path).query(line).expect(401);
  await member.get(path).query(line).expect(403);
  expect(make).not.toHaveBeenCalled();
  grant('speech.read');
  const clip = await member.get(path).query(line).expect(200);
  expect(compiled.openApi.paths[path].get.responses[200].content).toHaveProperty([clip.headers['content-type']]);
  await member.get(path).query(line).expect(200);
  await member.head(path).query(line).expect(200);
  expect(make).toHaveBeenCalledTimes(1);
  valid('get', path, await member.get(path).expect(400));
  state.current = false;
  await member.get(path).query({ text: 'Another line' }).expect(403);
  expect(make).toHaveBeenCalledTimes(1);
});

it('reports a provider failure', async () => {
  const { as, grant, valid } = await mounted(vi.fn(async () => { throw new Error('down'); }));
  grant('speech.read');
  valid('get', path, await as('member').get(path).query(line).expect(503));
});
