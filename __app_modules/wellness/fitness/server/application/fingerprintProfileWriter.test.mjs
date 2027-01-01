// @vitest-environment node
// __backend/src/3_applications/fitness/fingerprintProfileWriter.test.mjs
import { expect, test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ManageAccess } from './usecases/ManageAccess.mjs';
import { YamlUserProfileDatastore } from '#adapters/persistence/yaml/YamlUserProfileDatastore.mjs';
import {
  addFingerprintEntry,
  removeFingerprintEntry,
  createFingerprintProfileWriter,
} from "./fingerprintProfileWriter.mjs";

test('addFingerprintEntry appends without mutating input', () => {
  const profile = { username: 'test-user', identities: { admin: true } };
  const next = addFingerprintEntry(profile, { id: 'u1', finger: 'right-index', enrolled: '2026-06-17' });
  assert.equal(profile.identities.fingerprints, undefined); // original untouched
  assert.equal(next.identities.admin, true);                // preserved
  assert.deepEqual(next.identities.fingerprints, [{ id: 'u1', finger: 'right-index', enrolled: '2026-06-17' }]);
});

test('removeFingerprintEntry drops the matching uuid only', () => {
  const profile = { identities: { fingerprints: [{ id: 'u1' }, { id: 'u2' }] } };
  const next = removeFingerprintEntry(profile, 'u1');
  assert.deepEqual(next.identities.fingerprints, [{ id: 'u2' }]);
  assert.deepEqual(profile.identities.fingerprints, [{ id: 'u1' }, { id: 'u2' }]); // input untouched
});

test('writer.addFingerprint reads → mutates → writes → reloads cache', async () => {
  let written; let reloaded;
  const datastore = {
    readProfile: () => ({ identities: { fingerprints: [] } }),
    writeProfile: (u, c) => { written = { u, c }; },
  };
  const profileCache = { refresh: (u) => { reloaded = u; } };
  const writer = createFingerprintProfileWriter({ datastore, profileCache });
  await writer.addFingerprint('test-user', { id: 'u9', finger: 'left-thumb', enrolled: '2026-06-17' });

  assert.equal(written.u, 'test-user');
  assert.deepEqual(written.c.identities.fingerprints, [{ id: 'u9', finger: 'left-thumb', enrolled: '2026-06-17' }]);
  assert.equal(reloaded, 'test-user');
});

test('writer.removeFingerprint reads → removes → writes → reloads cache', async () => {
  let written; let reloaded;
  const datastore = {
    readProfile: () => ({ identities: { fingerprints: [{ id: 'u1' }, { id: 'u2' }] } }),
    writeProfile: (_u, c) => { written = c; },
  };
  const profileCache = { refresh: (u) => { reloaded = u; } };
  const writer = createFingerprintProfileWriter({ datastore, profileCache });
  await writer.removeFingerprint('test-user', 'u1');
  assert.deepEqual(written.identities.fingerprints, [{ id: 'u2' }]);
  assert.equal(reloaded, 'test-user');
});

test('accepts empty identity blocks and retains sibling flags', () => {
  for (const identities of [null, { fingerprints: null, admin: true }]) {
    const result = addFingerprintEntry({ identities }, { id: 'added' });
    expect(result.identities.fingerprints[0].id).toBe('added');
    expect(result.identities.admin).toBe(identities?.admin);
  }
});

test('checks the stored profile before enrolling or removing a template on the reader', async () => {
  const datastore = { readProfile: () => ({ identities: { fingerprints: [null] } }), writeProfile: vi.fn() };
  const requestEnroll = vi.fn(), requestDelete = vi.fn();
  const access = new ManageAccess({
    userService: { getProfile: () => ({ identities: { fingerprints: [{ id: 'p1', finger: 'left' }] } }) },
    fitnessConfigService: { getAccessPolicy: () => ({ users: { primary: ['kid'] } }) },
    fingerprintProfileWriter: createFingerprintProfileWriter({ datastore, profileCache: { refresh: vi.fn() } }),
    resolveManageService: () => ({ requestEnroll, requestDelete }), logger: {},
  });
  vi.spyOn(access, 'gate').mockResolvedValue({ kind: 'authorized' });
  expect(await access.enroll('home', { username: 'kid', finger: 'right' })).toMatchObject({ kind: 'enrollment_failed' });
  expect(await access.remove('home', { username: 'kid', finger: 'left' })).toMatchObject({ kind: 'deletion_failed' });
  expect(requestEnroll).not.toHaveBeenCalled();
  expect(requestDelete).not.toHaveBeenCalled();
  expect(datastore.writeProfile).not.toHaveBeenCalled();
});

test('invalid stored identities prevent fingerprint changes and cache refresh', async () => {
  for (const profile of [false, [], 'bad', {identities:[]},
    {identities:{fingerprints:'bad'}}, {identities:{fingerprints:[null]}}]) {
    const datastore = {readProfile:()=>profile, writeProfile:vi.fn()};
    const profileCache = {refresh:vi.fn()};
    const writer = createFingerprintProfileWriter({datastore,profileCache});
    await expect(writer.addFingerprint('sample',{id:'test'})).rejects.toThrow();
    await expect(writer.removeFingerprint('sample','test')).rejects.toThrow();
    expect(datastore.writeProfile).not.toHaveBeenCalled();
    expect(profileCache.refresh).not.toHaveBeenCalled();
  }
});

test('a read error stops enrollment and removal before any write or refresh', async () => {
  const datastore = {readProfile:()=>{throw new Error('unreadable');}, writeProfile:vi.fn()};
  const profileCache = {refresh:vi.fn()};
  const writer = createFingerprintProfileWriter({datastore,profileCache});
  await expect(writer.addFingerprint('sample',{id:'test'})).rejects.toThrow('unreadable');
  await expect(writer.removeFingerprint('sample','test')).rejects.toThrow('unreadable');
  expect(datastore.writeProfile).not.toHaveBeenCalled();
  expect(profileCache.refresh).not.toHaveBeenCalled();
});

test('the YAML writer preserves private profile fields and only refreshes successful changes', async () => {
  const root = mkdtempSync(path.join(tmpdir(),'fingerprint-profile-'));
  try {
    const file = path.join(root,'profile.yml');
    const datastore = new YamlUserProfileDatastore({configService:{getUserDir:()=>root}});
    const profileCache = {refresh:vi.fn()};
    const writer = createFingerprintProfileWriter({datastore,profileCache});
    const prior = {roles:['member'],birthyear:1990,custom:{keep:true},
      identities:{admin:false,fingerprints:[{id:'existing',extra:true}]}};
    writeFileSync(file,JSON.stringify(prior));
    await writer.addFingerprint('sample',{id:'second',finger:'left-thumb',enrolled:'2026-01-01'});
    expect(datastore.readProfile('sample').identities.fingerprints).toHaveLength(2);
    await writer.removeFingerprint('sample','second');
    expect(datastore.readProfile('sample')).toEqual(prior);
    writeFileSync(file,'private: [');
    await expect(writer.addFingerprint('sample',{id:'test'})).rejects.toThrow(/profile/i);
    await expect(writer.removeFingerprint('sample','existing')).rejects.toThrow(/profile/i);
    expect(readFileSync(file,'utf8')).toBe('private: [');
    expect(profileCache.refresh).toHaveBeenCalledTimes(2);
  } finally {
    rmSync(root,{recursive:true,force:true});
  }
});
