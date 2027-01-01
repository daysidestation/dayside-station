import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { YamlTokenRegistry } from './YamlTokenRegistry.mjs';

const at = '2026-11-01T12:00:00.000Z';
const card = {
  token: 'sch:SAMPLECARD', tokenClass: 'identify', subject: { learnerId: 'sample' },
  issuedAt: at, expiresAt: null, revokedAt: null,
};
const revoked = { ...card, revokedAt: at, useCount: 3, extension: { revision: 1 } };
const sheet = {
  ...card, tokenClass: 'subject_next', subject: { learnerId: 'sample', subject: 'reading' },
  accessCode: '654321', accessCodeExpiresAt: '2099-01-01T00:00:00Z', maxUses: 1,
};
const expired = {
  ...card, tokenClass: 'issue_document', subject: { sessionId: 'sample' },
  issuedAt: '2000-01-01T00:00:00.000Z', expiresAt: '2000-01-03T00:00:00.000Z',
};
let root, file, registry;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'school-card-'));
  registry = new YamlTokenRegistry({ configService: { getHouseholdPath: () => root } });
  file = path.join(root, 'SAMPLECARD.yml');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it('keeps revocation, previous uses and owner fields through a metadata update and retry', async () => {
  fs.writeFileSync(file, yaml.dump(revoked), { mode: 0o600 });
  await registry.put({ ...card, metadata: 'edited' });
  expect(await registry.claim(card)).toEqual({ status: 'duplicate', record: { ...revoked, metadata: 'edited' } });
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
});

it('counts a legacy first use and preserves group write access through revocation', async () => {
  fs.writeFileSync(file, yaml.dump(sheet));
  fs.chmodSync(file, 0o664);
  expect(await registry.getByAccessCode(sheet.accessCode)).toEqual(sheet);
  await registry.recordUse(sheet.token, { at });
  expect(await registry.get(sheet.token)).toMatchObject({ useCount: 1 });
  await registry.revoke(sheet.token, { at });
  expect(await registry.get(sheet.token)).toMatchObject({ useCount: 1, revokedAt: at });
  expect(await registry.getByAccessCode(sheet.accessCode)).toBeNull();
  expect(fs.statSync(file).mode & 0o777).toBe(0o664);
});

it('never resolves a scan or panel code for a record it cannot count or revoke', async () => {
  await registry.put(sheet);
  for (const fields of [
    { useCount: null }, { useCount: '2' }, { useCount: 1.5 }, { mountUses: null },
    { subject: null }, { token: 'sch:OTHER' }, { tokenClass: '' },
  ]) {
    const text = yaml.dump({ ...sheet, ...fields });
    fs.writeFileSync(file, text);
    expect(await registry.get(sheet.token)).toBeNull();
    expect(await registry.getByAccessCode(sheet.accessCode)).toBeNull();
    expect(await registry.liveAccessCodes()).toEqual(new Set());
    await expect(registry.recordUse(sheet.token, { at })).rejects.toMatchObject({ code: 'TOKEN_UNREADABLE' });
    await expect(registry.revoke(sheet.token, { at })).rejects.toMatchObject({ code: 'TOKEN_UNREADABLE' });
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  }
});

it('does not resolve or index a linked token that cannot be updated', async () => {
  const text = yaml.dump(sheet);
  fs.writeFileSync(file + '.target', text);
  fs.symlinkSync(file + '.target', file);
  expect(await registry.liveAccessCodes()).toEqual(new Set());
  expect(await registry.get(sheet.token)).toBeNull();
  expect(await registry.getByAccessCode(sheet.accessCode)).toBeNull();
  await expect(registry.revoke(sheet.token, { at })).rejects.toMatchObject({ code: 'TOKEN_UNREADABLE' });
  expect(fs.readFileSync(file, 'utf8')).toBe(text);
});

it('does not write a token that subsequent scans and mutations would refuse', async () => {
  await expect(registry.claim({ ...sheet, useCount: null })).rejects.toThrow();
  expect(fs.existsSync(file)).toBe(false);
  await registry.put(sheet);
  await expect(registry.put({ ...sheet, subject: null })).rejects.toThrow();
  expect(await registry.get(sheet.token)).toEqual(sheet);
});

it('keeps tokens and parser excerpts out of unreadable record diagnostics', async () => {
  const logger = { warn: vi.fn() };
  const sweep = new YamlTokenRegistry({ configService: { getHouseholdPath: () => root }, logger });
  fs.writeFileSync(file, 'private_example: [broken');
  await sweep.prune();
  expect(logger.warn).toHaveBeenCalledWith('school.tokens.record-unreadable', expect.any(Object));
  expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(/private_example|SAMPLECARD/);
});

it('refuses to claim or replace a damaged token record and retains the original bytes', async () => {
  for (const text of ['revokedAt: [', '', 'null', 'false', '[]', '{}', yaml.dump({ ...revoked, token: 'sch:OTHER' }),
    yaml.dump({ ...revoked, subject: [] }), yaml.dump({ ...revoked, useCount: 'wrong' })]) {
    fs.writeFileSync(file, text);
    await expect(registry.claim(card)).rejects.toMatchObject({ code: 'TOKEN_UNREADABLE' });
    await expect(registry.put(card)).rejects.toMatchObject({ code: 'TOKEN_UNREADABLE' });
    await expect(registry.recordUse(card.token, { at })).rejects.toMatchObject({ code: 'TOKEN_UNREADABLE' });
    await expect(registry.revoke(card.token, { at })).rejects.toMatchObject({ code: 'TOKEN_UNREADABLE' });
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  }
  fs.writeFileSync(file, yaml.dump(revoked));
  expect(await registry.claim(card)).toEqual({ status: 'duplicate', record: revoked });
});

it('distinguishes denied reads from a first claim and keeps scans tolerant', async () => {
  const text = yaml.dump(revoked);
  fs.writeFileSync(file, text);
  const read = fs.promises.readFile;
  const spy = vi.spyOn(fs.promises, 'readFile').mockImplementation(async (name, ...args) => {
    if (name === file) throw Object.assign(new Error('denied'), { code: 'EACCES' });
    return read(name, ...args);
  });
  try {
    expect(await registry.get(card.token)).toBeNull();
    await expect(registry.claim(card)).rejects.toMatchObject({ code: 'TOKEN_UNREADABLE' });
    await expect(registry.put(card)).rejects.toMatchObject({ code: 'TOKEN_UNREADABLE' });
  } finally { spy.mockRestore(); }
  expect(fs.readFileSync(file, 'utf8')).toBe(text);
});

it('keeps a dangling link and accepts a claim only after the path is absent', async () => {
  fs.symlinkSync('gone.yml', file);
  await expect(registry.claim(card)).rejects.toMatchObject({ code: 'TOKEN_UNREADABLE' });
  expect(fs.readlinkSync(file)).toBe('gone.yml');
  fs.unlinkSync(file);
  expect(await registry.claim(card)).toEqual({ status: 'accepted', record: card });
});

it('keeps a damaged record bearing another token even when its expiry has passed', async () => {
  const text = yaml.dump({ ...expired, token: 'sch:OTHER' });
  fs.writeFileSync(file, text);
  expect(await registry.prune()).toEqual({ removed: 0, kept: 1 });
  expect(fs.readFileSync(file, 'utf8')).toBe(text);
});

it('prunes only an expiring token with a clear expiry after issuance', async () => {
  for (const fields of [
    { tokenClass: 'identify' }, { tokenClass: 'learning_action' }, { tokenClass: 'future_class' },
    { expiresAt: 1 }, { expiresAt: '1' }, { expiresAt: '2000-02-31T00:00:00.000Z' },
    { expiresAt: '1999-12-12T00:00:00.000Z' }, { issuedAt: null },
  ]) {
    const text = yaml.dump({ ...expired, ...fields });
    fs.writeFileSync(file, text);
    expect(await registry.prune(), JSON.stringify(fields)).toEqual({ removed: 0, kept: 1 });
    expect(fs.readFileSync(file, 'utf8')).toBe(text);
  }
  fs.writeFileSync(file, yaml.dump(expired));
  expect(await registry.prune()).toEqual({ removed: 1, kept: 0 });
  expect(fs.existsSync(file)).toBe(false);
});

it('does not prune a now unreadable record on the strength of a previous walk', async () => {
  const text = yaml.dump(expired);
  fs.writeFileSync(file, text);
  await registry.liveAccessCodes();
  const spy = vi.spyOn(fs.promises, 'readFile').mockRejectedValue(Object.assign(new Error('denied'), { code: 'EACCES' }));
  try { expect(await registry.prune()).toEqual({ removed: 0, kept: 1 }); }
  finally { spy.mockRestore(); }
  expect(fs.readFileSync(file, 'utf8')).toBe(text);
});

it('does not bring back an omitted panel code while preserving extensions', async () => {
  const base = { ...card, tokenClass: 'subject_next', subject: { learnerId: 'sample', subject: 'reading' } };
  await registry.put({ ...base, accessCode: '654321', accessCodeExpiresAt: '2099-01-01T00:00:00Z', maxUses: 1, extra: true });
  await registry.put(base);
  expect(await registry.get(card.token)).toEqual({ ...base, extra: true });
  expect(await registry.getByAccessCode('654321')).toBeNull();
});
