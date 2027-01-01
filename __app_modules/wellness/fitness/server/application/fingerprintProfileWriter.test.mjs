// @vitest-environment node
// __backend/src/3_applications/fitness/fingerprintProfileWriter.test.mjs
import { expect, test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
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

test('invalid stored identities prevent fingerprint changes and cache refresh', async () => {
  for (const profile of [false, [], 'bad', {identities:null}, {identities:[]},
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
