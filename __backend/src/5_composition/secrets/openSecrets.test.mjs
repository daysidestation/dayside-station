import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { openSecrets } from './openSecrets.mjs';

describe('openSecrets', () => {
  let dir;
  afterEach(() => dir && fs.rmSync(dir, { recursive: true, force: true }));

  it('builds a ConfigService over the configured provider (not the process singleton)', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-secrets-'));
    fs.mkdirSync(path.join(dir, 'household/auth'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'users/alice'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'household/household.yml'), 'head: alice\nusers: [alice]\n');
    fs.writeFileSync(path.join(dir, 'users/alice/profile.yml'), 'username: alice\n');
    fs.writeFileSync(path.join(dir, 'household/auth/plex.yml'), 'token: abc\n');
    const a = await openSecrets({ dataDir: dir, env: {} });
    const b = await openSecrets({ dataDir: dir, env: {} });
    expect(a.getHouseholdAuth('plex')).toEqual({ token: 'abc' });
    expect(a).not.toBe(b);

    fs.mkdirSync(path.join(dir, 'system/config'), { recursive: true });
    const authFile = path.join(dir, 'system/config/auth.yml');
    for (const auth of [
      'iam:\n  release_revision: pinned\n',
      'iam:\n  households:\n    default:\n      sessions: scoped\n',
      'iam:\n  households:\n    other:\n      sessions: scoped\n',
    ]) {
      fs.writeFileSync(authFile, auth);
      const scoped = await openSecrets({ dataDir: dir, env: {} });
      expect(scoped.getHouseholdAuth('plex')).toBeNull();
      expect(scoped.getHouseholdAuth('plex', 'default')).toEqual({ token: 'abc' });
    }

    fs.mkdirSync(path.join(dir, 'household-other'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'household-other/household.yml'), 'head: bob\nusers: [bob]\n');
    fs.mkdirSync(path.join(dir, 'users/bob'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'users/bob/profile.yml'), 'username: bob\nhousehold_id: other\n');
    fs.rmSync(authFile);
    const multi = await openSecrets({ dataDir: dir, env: {} });
    expect(multi.getHouseholdAuth('plex')).toBeNull();
    expect(multi.getHouseholdAuth('plex', 'default')).toEqual({ token: 'abc' });
  });
});
