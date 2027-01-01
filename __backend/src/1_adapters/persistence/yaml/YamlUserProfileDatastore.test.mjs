// @vitest-environment node
// __backend/src/1_adapters/persistence/yaml/YamlUserProfileDatastore.test.mjs
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { YamlUserProfileDatastore } from './YamlUserProfileDatastore.mjs';

test('readProfile loads <userDir>/profile.yml via the injected loader', () => {
  let loadedPath;
  const store = new YamlUserProfileDatastore({
    configService: { getUserDir: (u) => `/data/users/${u}` },
    load: (p) => { loadedPath = p; return { username: 'test-user' }; },
    save: () => {},
  });
  const profile = store.readProfile('test-user');
  assert.equal(loadedPath, '/data/users/test-user/profile.yml');
  assert.deepEqual(profile, { username: 'test-user' });
});

test('readProfile returns null when the file is missing', () => {
  const store = new YamlUserProfileDatastore({
    configService: { getUserDir: (u) => `/data/users/${u}` },
    load: () => null,
    save: () => {},
  });
  assert.equal(store.readProfile('ghost'), null);
});

test('writeProfile saves to <userDir>/profile.yml via the injected saver', () => {
  let savedPath; let savedContent;
  const store = new YamlUserProfileDatastore({
    configService: { getUserDir: (u) => `/data/users/${u}` },
    load: () => ({}),
    save: (p, c) => { savedPath = p; savedContent = c; },
  });
  store.writeProfile('test-user', { identities: { fingerprints: [{ id: 'u1' }] } });
  assert.equal(savedPath, '/data/users/test-user/profile.yml');
  assert.deepEqual(savedContent, { identities: { fingerprints: [{ id: 'u1' }] } });
});

test('a profile replacement checks the same destination that receives the write', () => {
  let read, saved, sequence = 0;
  const store = new YamlUserProfileDatastore({
    configService:{getUserDir:()=>'/fixture/'+(++sequence)},
    load: file => { read = file; return {}; },
    save: file => { saved = file; },
  });
  store.writeProfile('sample',{});
  assert.equal(read,saved);
});

test('constructor rejects a configService without getUserDir', () => {
  assert.throws(() => new YamlUserProfileDatastore({ configService: {} }), /getUserDir/);
});

test('rejects profile writes when shared identity migration is transitioning', () => {
 let writes = 0;
 const store = new YamlUserProfileDatastore({configService:{getUserDir:u=>`/data/users/${u}`},load:()=>({}),save:()=>{writes++;},assertWritable:()=>{throw Object.assign(new Error('busy'),{code:'migration_busy'});}});
 assert.throws(()=>store.writeProfile('test-user',{}),{code:'migration_busy'});
 assert.equal(writes,0);
});

describe('profile file preservation', () => {
  let root, file, store;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'user-profile-'));
    file = path.join(root,'profile.yml');
    store = new YamlUserProfileDatastore({configService:{getUserDir:()=>root}});
  });
  afterEach(() => rmSync(root,{recursive:true,force:true}));

  test('retains roles and owner extensions when adding an identity', () => {
    const profile = {display_name:'Sample', roles:['member'], birthyear:1990, custom:{value:false}};
    writeFileSync(file,JSON.stringify(profile));
    const updated = {...store.readProfile('sample'), identities:{fingerprints:[{id:'test'}]}};
    store.writeProfile('sample',updated);
    expect(store.readProfile('sample')).toEqual({...profile,identities:{fingerprints:[{id:'test'}]}});
  });

  test('refuses to overwrite malformed or non-mapping profile documents', () => {
    for (const text of ['private: [', '', 'null', 'false', '2026-01-01', '[]', 'name']) {
      writeFileSync(file,text);
      expect(() => store.readProfile('sample'),text).toThrow(/profile/i);
      expect(() => store.writeProfile('sample',{}),text).toThrow(/profile/i);
      expect(readFileSync(file,'utf8')).toBe(text);
    }
  });

  test('a missing profile can be initialized', () => {
    expect(store.readProfile('sample')).toBeNull();
    store.writeProfile('sample',{display_name:'Sample'});
    expect(store.readProfile('sample')).toEqual({display_name:'Sample'});
  });

  test('refuses to replace an unreadable profile link', () => {
    symlinkSync('missing.yml',file);
    expect(() => store.writeProfile('sample',{})).toThrow(/profile/i);
    expect(readlinkSync(file)).toBe('missing.yml');
  });
});
