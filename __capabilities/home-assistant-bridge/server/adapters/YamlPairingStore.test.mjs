import { describe, it, expect, afterEach } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import yaml from 'js-yaml';
import { YamlPairingStore } from './YamlPairingStore.mjs';

const dirs = [];
const tempDir = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-pair-')); dirs.push(dir); return dir; };
const storeIn = dir => new YamlPairingStore({ basePath: () => path.join(dir, 'pairings') });
const store = () => storeIn(tempDir());
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const writeYaml = (file, data) => fs.writeFileSync(file, yaml.dump(data));
const readYaml = file => yaml.load(fs.readFileSync(file, 'utf8'));

afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true }); });

describe('YamlPairingStore', () => {
  it('redeems a code once for a token that verifies', async () => {
    const s = store();
    const { code } = await s.createCode({ now: 0 });
    const { pairingId, token } = await s.redeem({ code, label: 'HA', now: 1 });
    expect((await s.verify(token)).id).toBe(pairingId);
    await expect(s.redeem({ code, label: 'again', now: 2 })).rejects.toMatchObject({ code: 'PAIRING_CODE_INVALID', name: 'AuthorizationError' });
  });
  it('refuses an expired code', async () => {
    const s = store();
    const { code } = await s.createCode({ now: 0 });
    await expect(s.redeem({ code, label: 'HA', now: 10 * 60_000 + 1 })).rejects.toMatchObject({ status: 401 });
  });
  it('never writes the raw token or code to disk, and revoke cuts access', async () => {
    const dir = tempDir();
    const s = storeIn(dir);
    const { code } = await s.createCode({ now: 0 });
    const { pairingId, token } = await s.redeem({ code, label: 'HA', now: 1 });
    const raw = fs.readFileSync(path.join(dir, 'pairings.yml'), 'utf8');
    expect(raw).not.toContain(token); expect(raw).not.toContain(code);
    expect(await s.revoke(pairingId)).toBe(true);
    expect(await s.verify(token)).toBeNull();
  });
  it('issues 8-character codes, lists pairings without hashes and records lastSeenAt on touch', async () => {
    const s = store();
    const { code, expiresAt } = await s.createCode({ now: 0 });
    expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
    expect(expiresAt).toBe(10 * 60_000);
    const { pairingId } = await s.redeem({ code, label: 'HA', now: 1 });
    await s.touch(pairingId, 50);
    expect(await s.list()).toEqual([{ id: pairingId, label: 'HA', createdAt: 1, lastSeenAt: 50 }]);
  });
  it('accepts a code typed in lowercase with spaces, dashes and a trailing newline', async () => {
    const s = store();
    const { code } = await s.createCode({ now: 0 });
    const typed = ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4).toLowerCase()}\n`;
    await expect(s.redeem({ code: typed, label: 'HA', now: 1 })).resolves.toHaveProperty('token');
  });
  it('reads only the .yml file it writes, so a stray .yaml neither shadows nor is shadowed', async () => {
    const dir = tempDir();
    const token = 'stray-token';
    writeYaml(path.join(dir, 'pairings.yaml'), { pairings: { stray: { tokenHash: sha(token), label: 'Stray', createdAt: 0, lastSeenAt: null } } });
    const s = storeIn(dir);
    expect(await s.verify(token)).toBeNull();
    expect(await s.list()).toEqual([]);
    const { code } = await s.createCode({ now: 0 });
    const redeemed = await s.redeem({ code, label: 'HA', now: 1 });
    expect((await s.verify(redeemed.token)).id).toBe(redeemed.pairingId);
  });
  it('refuses to treat a document that is not a mapping as empty', async () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'pairings.yml'), '- just\n- a list\n');
    await expect(storeIn(dir).list()).rejects.toThrow(/mapping/);
  });
  it('skips a corrupt pairing entry and still verifies a good token', async () => {
    const dir = tempDir();
    const s = storeIn(dir);
    const { code } = await s.createCode({ now: 0 });
    const { pairingId, token } = await s.redeem({ code, label: 'HA', now: 1 });
    const file = path.join(dir, 'pairings.yml');
    const doc = readYaml(file);
    doc.pairings = { broken: { tokenHash: 'not-hex', label: 'Bad' }, nohash: { label: 'Bad' }, wrongtype: 7, ...doc.pairings };
    writeYaml(file, doc);
    expect((await s.verify(token)).id).toBe(pairingId);
  });
  it('revoke reports false for an unknown id and leaves the file alone', async () => {
    const dir = tempDir();
    const s = storeIn(dir);
    expect(await s.revoke('nope')).toBe(false);
    expect(fs.existsSync(path.join(dir, 'pairings.yml'))).toBe(false);
  });
  it('keeps unknown top-level keys when it writes', async () => {
    const dir = tempDir();
    const file = path.join(dir, 'pairings.yml');
    writeYaml(file, { version: 2, note: 'kept' });
    await storeIn(dir).createCode({ now: 0 });
    expect(readYaml(file)).toMatchObject({ version: 2, note: 'kept' });
  });
  it('tightens a file that already exists with wider permissions', async () => {
    const dir = tempDir();
    const file = path.join(dir, 'pairings.yml');
    fs.writeFileSync(file, 'pairings: {}\n', { mode: 0o644 });
    fs.chmodSync(file, 0o644);
    await storeIn(dir).createCode({ now: 0 });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });
  it('creates the file readable by its owner only and keeps it so across writes', async () => {
    const dir = tempDir();
    await storeIn(dir).createCode({ now: 0 });
    await storeIn(dir).createCode({ now: 1 });
    expect(fs.statSync(path.join(dir, 'pairings.yml')).mode & 0o777).toBe(0o600);
  });
});
