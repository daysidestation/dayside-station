import { describe, it, expect } from 'vitest';
import { ManageAccess } from './ManageAccess.mjs';

const profiles = {
  parent: { identities: { fingerprints: [{ id: 'p1', finger: 'right-index' }, { id: 'p2', finger: 'left-thumb' }] } },
  kid: { identities: { fingerprints: [{ id: 'k1', finger: 'left-thumb' }] } },
};
const build = (requestQuality) => new ManageAccess({
  userService: { getProfile: (u) => profiles[u], getAllProfiles: () => profiles },
  fitnessConfigService: { getAccessPolicy: () => ({ users: { admin: ['parent'], primary: ['kid'] } }) },
  resolveManageService: () => ({ requestQuality }),
  logger: {},
});
const fingers = (list, user) => list.find((u) => u.username === user).fingerprints;

describe('listFingerprintsWithQuality', () => {
  it('attaches each print’s quality, naming whom it can be mistaken for', async () => {
    const access = build(async () => ({
      success: true,
      qualities: {
        p1: { passed: 5, total: 5, grade: 'strong' },
        k1: { passed: 1, total: 5, grade: 'weak', collidesWith: 'p2' },
      },
    }));
    const list = await access.listFingerprintsWithQuality('home');
    expect(fingers(list, 'parent')[0].quality).toEqual({ passed: 5, total: 5, grade: 'strong' });
    expect(fingers(list, 'kid')[0].quality).toEqual({ passed: 1, total: 5, grade: 'weak', resembles: 'parent' });
    expect(JSON.stringify(list)).not.toMatch(/p1|p2|k1/);
  });

  it('still lists the prints when the reader cannot be asked', async () => {
    const access = build(async () => ({ success: false, error: 'timeout' }));
    const list = await access.listFingerprintsWithQuality('home');
    expect(fingers(list, 'parent').map((f) => f.finger)).toEqual(['right-index', 'left-thumb']);
    expect(fingers(list, 'parent')[0].quality).toBeUndefined();
  });

  it('marks a profile print the reader has no template for as missing', async () => {
    const access = build(async () => ({ success: true, qualities: { p1: { passed: 5, total: 5, grade: 'strong' } } }));
    const list = await access.listFingerprintsWithQuality('home');
    expect(fingers(list, 'parent')[1].quality).toEqual({ grade: 'missing' });
    expect(fingers(list, 'kid')[0].quality).toEqual({ grade: 'missing' });
  });
});

describe('enroll duplicate', () => {
  it('names the owner and which of their fingers the new print matched', async () => {
    const withNames = {
      parent: { display_name: 'Parent', identities: { fingerprints: [{ id: 'p1', finger: 'right-index' }] } },
      kid: { display_name: 'Kid', identities: { fingerprints: [{ id: 'k1', finger: 'right-index' }, { id: 'k2', finger: 'left-thumb' }] } },
    };
    const access = new ManageAccess({
      userService: { getProfile: (u) => withNames[u], getAllProfiles: () => withNames },
      fitnessConfigService: { getAccessPolicy: () => ({ users: { admin: ['parent'], primary: ['kid'] } }) },
      identityRelay: { adminVerifiedWithin: () => ({ userId: 'parent' }) },
      resolveManageService: () => ({ requestEnroll: async () => ({ success: false, error: 'duplicate', matchedUuid: 'k2' }) }),
      logger: {},
    });
    const outcome = await access.enroll('home', { username: 'parent', finger: 'left-index' });
    expect(outcome).toEqual({ kind: 'duplicate_finger', registeredTo: 'Kid', registeredUsername: 'kid', registeredFinger: 'left-thumb' });
  });
});
