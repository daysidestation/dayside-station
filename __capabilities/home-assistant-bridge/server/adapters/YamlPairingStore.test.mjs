import { describe, it, expect } from 'vitest';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { YamlPairingStore } from './YamlPairingStore.mjs';

const store = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-pair-')); return new YamlPairingStore({ basePath: () => path.join(dir, 'pairings') }); };

describe('YamlPairingStore', () => {
  it('redeems a code once for a token that verifies', async () => {
    const s = store();
    const { code } = await s.createCode({ now: 0 });
    const { pairingId, token } = await s.redeem({ code, label: 'HA', now: 1 });
    expect((await s.verify(token)).id).toBe(pairingId);
    await expect(s.redeem({ code, label: 'again', now: 2 })).rejects.toMatchObject({ code: 'PAIRING_CODE_INVALID' });
  });
  it('refuses an expired code', async () => {
    const s = store();
    const { code } = await s.createCode({ now: 0 });
    await expect(s.redeem({ code, label: 'HA', now: 10 * 60_000 + 1 })).rejects.toMatchObject({ status: 401 });
  });
  it('never writes the raw token or code to disk, and revoke cuts access', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-pair-'));
    const s = new YamlPairingStore({ basePath: () => path.join(dir, 'pairings') });
    const { code } = await s.createCode({ now: 0 });
    const { pairingId, token } = await s.redeem({ code, label: 'HA', now: 1 });
    const raw = fs.readFileSync(path.join(dir, 'pairings.yml'), 'utf8');
    expect(raw).not.toContain(token); expect(raw).not.toContain(code);
    await s.revoke(pairingId);
    expect(await s.verify(token)).toBeNull();
  });
  it('issues 8-character codes, lists pairings without hashes and records lastSeenAt on touch', async () => {
    const s = store();
    const { code, expiresAt } = await s.createCode({ now: 0 });
    expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
    expect(expiresAt).toBe(10 * 60_000);
    const { pairingId } = await s.redeem({ code: code.toLowerCase(), label: 'HA', now: 1 });
    await s.touch(pairingId, 50);
    expect(await s.list()).toEqual([{ id: pairingId, label: 'HA', createdAt: 1, lastSeenAt: 50 }]);
  });
});
