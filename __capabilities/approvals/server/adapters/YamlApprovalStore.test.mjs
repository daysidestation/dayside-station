import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loadYaml } from '#system/utils/FileIO.mjs';
import { ApprovalRequest } from '../domain/ApprovalRequest.mjs';
import { T0, TZ, actor, pianoType } from '../domain/fixtures/approvalTypes.mjs';
import { CLOSED_KEPT_MS, YamlApprovalStore } from './YamlApprovalStore.mjs';

let dir, base;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'approval-store-'));
  base = path.join(dir, 'requests');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const raised = id => ApprovalRequest.raise({
  id, type: pianoType(), subjectId: 'user_3', deviceId: 'piano', nowMs: T0,
});
const open = () => new YamlApprovalStore({ basePath: () => base, nowMs: () => T0 + 10 });

it('updates the sole .yaml file and reloads both open and closed requests', async () => {
  const store = new YamlApprovalStore({ basePath: () => base, nowMs: () => T0 + 10 });
  const first = raised('apr-1111111111111111');
  await store.save(first);
  fs.renameSync(base + '.yml', base + '.yaml');
  fs.chmodSync(base + '.yaml', 0o600);
  const closed = first.withdraw(T0 + 1);
  await store.save(closed);
  const second = raised('apr-2222222222222222');
  await store.save(second);
  expect(fs.readdirSync(dir)).toEqual(['requests.yaml']);
  expect(fs.statSync(base + '.yaml').mode & 0o777).toBe(0o600);
  const reopened = open();
  expect(await reopened.get(first.id)).toEqual(closed);
  expect(await reopened.get(second.id)).toEqual(second);
});

it('leaves conflicting approval histories intact and reloads after reconciliation', async () => {
  const store = new YamlApprovalStore({ basePath: () => base, nowMs: () => T0 + 10 });
  const first = raised('apr-1111111111111111');
  await store.save(first);
  const original = fs.readFileSync(base + '.yml');
  fs.renameSync(base + '.yml', base + '.yaml');
  fs.writeFileSync(base + '.yml', 'requests: {}');
  const closed = first.withdraw(T0 + 1);
  await expect(store.save(closed)).rejects.toMatchObject({ code: 'YAML_AMBIGUOUS' });
  await expect(open().list()).rejects.toMatchObject({ code: 'YAML_AMBIGUOUS' });
  expect(fs.readFileSync(base + '.yaml')).toEqual(original);
  expect(fs.readFileSync(base + '.yml', 'utf8')).toBe('requests: {}');
  fs.unlinkSync(base + '.yml');
  expect(await open().get(first.id)).toEqual(first);
  await store.save(closed);
  expect(fs.readdirSync(dir)).toEqual(['requests.yaml']);
  expect(await open().get(first.id)).toEqual(closed);
});

it('preserves stored document and request annotations without accepting extra fields from the caller', async () => {
  const store = open();
  const first = raised('apr-1111111111111111');
  await store.save(first);
  const doc = loadYaml(base);
  doc.annotation = { owner: 'desk' };
  doc.requests[first.id].review = { labels: ['retained'] };
  fs.writeFileSync(base + '.yml', JSON.stringify(doc));
  const closed = (await open().get(first.id)).withdraw(T0 + 1);
  await store.save({ ...closed, review: { labels: ['stale'] }, nonce: 'transient', credential: 'transient' });
  expect(loadYaml(base)).toEqual({
    ...doc, requests: { [first.id]: { ...doc.requests[first.id], status: 'withdrawn', closedAt: T0 + 1 } },
  });
  expect(await open().get(first.id)).toEqual(closed);
});

it('refuses dates masquerading as mappings or an unknown status before pruning older requests', async () => {
  const first = raised('apr-1111111111111111');
  const store = new YamlApprovalStore({ basePath: () => base, nowMs: () => T0 + CLOSED_KEPT_MS + 1 });
  for (const source of [
    'requests: 2026-01-01',
    'requests: { apr-2222222222222222: 2026-01-01 }',
    JSON.stringify({ requests: { [first.id]: { ...first, status: 'awaiting-review', closedAt: T0 } } }),
    JSON.stringify({ requests: { [first.id]: { ...first, status: 'withdrawn', closedAt: '0' } } }),
  ]) {
    fs.writeFileSync(base + '.yml', source);
    await expect(store.save(raised('apr-2222222222222222'))).rejects.toMatchObject({ code: 'YAML_WRONG_SHAPE' });
    expect(fs.readFileSync(base + '.yml', 'utf8')).toBe(source);
  }
});

it('refuses to copy proof material from stored extensions or proposed notifications', async () => {
  const store = open();
  const first = raised('apr-1111111111111111');
  await store.save(first);
  const file = base + '.yml';
  const previous = fs.readFileSync(file);
  for (const field of ['nonce', 'nonceId', 'signature', 'credential', 'access_token']) {
    const proposed = { ...first, notified: [{ userId: 'sample', [field]: 'transient' }] };
    await expect(store.save(proposed)).rejects.toThrow();
    expect(fs.readFileSync(file)).toEqual(previous);
  }
  const doc = loadYaml(base);
  doc.requests[first.id].extension = { challenge: { nonce: 'transient' } };
  const invalid = JSON.stringify(doc);
  fs.writeFileSync(file, invalid);
  await expect(store.save(first)).rejects.toThrow();
  expect(fs.readFileSync(file, 'utf8')).toBe(invalid);
});

it('reloads the public decision fields and retains legacy closure timing', async () => {
  let now = T0 + 10;
  const store = new YamlApprovalStore({ basePath: () => base, nowMs: () => now });
  const decision = raised('apr-1111111111111111').markNotified([{ userId: 'user_1', delivered: true }], T0)
    .decide({ type: pianoType(), actor: actor('user_1'), via: 'deny', decision: { decision: 'deny' },
      nowMs: now, timezone: TZ });
  await store.save(decision);
  expect(await open().get(decision.id)).toEqual(decision);
  const legacy = loadYaml(base);
  delete legacy.requests[decision.id].closedAt;
  fs.writeFileSync(base + '.yml', JSON.stringify(legacy));
  now = T0 + CLOSED_KEPT_MS + 1;
  await store.save(raised('apr-2222222222222222'));
  expect(await open().get(decision.id)).toBeNull();
});

it('retains a closed request through the cutoff and always keeps pending requests', async () => {
  let now = T0;
  const store = new YamlApprovalStore({ basePath: () => base, nowMs: () => now });
  const first = raised('apr-1111111111111111');
  const closed = raised('apr-2222222222222222').withdraw(T0 + 1);
  await store.save(closed);
  now = closed.closedAt + CLOSED_KEPT_MS;
  await store.save(first);
  expect(await open().get(closed.id)).toEqual(closed);
  now++;
  await store.save(first);
  expect(await open().list()).toEqual([first]);
});
