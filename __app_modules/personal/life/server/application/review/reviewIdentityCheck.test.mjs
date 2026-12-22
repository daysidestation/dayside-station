import { describe, expect, it } from 'vitest';
import { checkProfileIdentity } from './reviewIdentityCheck.mjs';

describe('checkProfileIdentity', () => {
  it('passes when every username equals its directory name or is absent', () => {
    const profiles = new Map([
      ['member', { username: 'member' }],
      ['casey', { display_name: 'Casey' }],
      ['robin', { username: '' }],
    ]);
    expect(checkProfileIdentity(profiles)).toEqual({ ok: true, count: 0, directories: [] });
  });

  it('names the directories that differ and nothing from the profile', () => {
    const profiles = new Map([
      ['robin', { username: 'member' }],
      ['member', { username: 'member' }],
      ['casey', { username: 'someone-else', display_name: 'Casey' }],
    ]);
    const result = checkProfileIdentity(profiles);
    expect(result).toEqual({ ok: false, count: 2, directories: ['casey', 'robin'] });
    expect(JSON.stringify(result)).not.toContain('someone-else');
  });

  it('passes with no profiles', () => {
    expect(checkProfileIdentity(new Map())).toEqual({ ok: true, count: 0, directories: [] });
    expect(checkProfileIdentity(null)).toEqual({ ok: true, count: 0, directories: [] });
  });
});
