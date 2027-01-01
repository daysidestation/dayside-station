import { stringify } from 'yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, statSync, existsSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture } from './fixture.mjs';
import { resolve } from '../../../tools/scripts/registration/resolve.mjs';
import { emit } from '../../../tools/scripts/registration/emit.mjs';
import { publish } from '../../../tools/scripts/registration/write.mjs';
import { main } from '../../../tools/scripts/registration/cli.mjs';

import { rename } from 'node:fs/promises';
vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal();
  return {...fs, rename:vi.fn(fs.rename)};
});

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'registration-')); });
afterEach(() => rmSync(root, {recursive:true, force:true}));

const options = {reserved: [], exports: new Map()};
const records = ['demo', 'second'].map(name => {
  const dir = '__app_modules/example/' + name;
  const manifest = JSON.parse(JSON.stringify(fixture()).replaceAll('demo', name));
  manifest.features[0].api = ['/server-only'];
  for (const file of ['WebApp', 'StationApp', 'DemoLaunch', 'DemoWidget'])
    options.exports.set(dir + '/' + file + '.jsx', ['default']);
  return {path: dir + '/manifest.yaml', manifest};
});

it('is reproducible and removes stale owned artifacts', async () => {
  const model = resolve(records,options)
  const files = emit(model)
  expect(emit(resolve([...records].reverse(),options))).toEqual(files)
  await publish(root,files,{check:false})
  const next = emit({experiences:[],features:[]})
  await expect(publish(root,next,{check:true})).rejects.toThrow(/stale/)
  await publish(root,files,{check:true})
  await publish(root,next,{check:false})
  await publish(root,next,{check:true})
  for (const [path, bytes] of next) {
    expect(readFileSync(join(root,path),'utf8')).toBe(bytes);
    expect(bytes).not.toMatch(/demo|second/i);
  }
  for (const [path, bytes] of files) {
    if (!path.startsWith('__backend')) expect(bytes).not.toContain('server-only');
    if (!path.startsWith('frontend')) expect(bytes).not.toContain('.jsx');
  }
});

it('validates public exports without evaluating owner code or touching earlier output on failure', async () => {
  const owner = join(root, '__app_modules/household/homeline');
  mkdirSync(join(owner,'browser'), {recursive:true});
  const app = fixture().experiences[0];
  app.entry.file = './browser/kiosk.mjs';
  app.icon = {file:'@tabler/icons-react', exported:'IconPhone'};
  const save = () => writeFileSync(join(owner,'manifest.yaml'),
    stringify({...fixture(), experiences:[app]}));
  save();
  writeFileSync(join(owner,'browser/kiosk.mjs'), "throw Error('must not execute'); export default () => <div/>;");
  await main(root,{check:false});
  const paths = [...emit({experiences:[],features:[]}).keys()];
  const snapshot = () => paths.map(path => [statSync(join(root,path)).mtimeMs, readFileSync(join(root,path),'utf8')]);
  const initial = snapshot();
  expect(JSON.stringify(initial)).toContain('../../../../__app_modules/household/homeline/browser/kiosk.mjs');
  await main(root,{check:true});
  app.entry.exported = 'Missing';
  save();
  await expect(main(root,{check:false})).rejects.toThrow(/unapproved entry.*Missing/);
  app.entry = {file:'./browser/private.mjs', exported:'default'};
  writeFileSync(join(owner,'browser/private.mjs'), 'export default true');
  save();
  await expect(main(root,{check:false})).rejects.toThrow(/unapproved entry.*private/);
  expect(snapshot()).toEqual(initial);
  rmSync(owner,{recursive:true});
  await main(root,{check:false});
  await main(root,{check:true});
  expect(JSON.stringify(snapshot())).not.toMatch(/demo|homeline/i);
});

it('IF13.1: a moved entry stops generation, under its old path and under its new one', async () => {
  const owner = join(root, '__app_modules/household/homeline');
  mkdirSync(join(owner, 'browser'), {recursive:true});
  const app = fixture().experiences[0];
  const save = file => {
    app.entry = {file, exported:'default'};
    writeFileSync(join(owner, 'manifest.yaml'), stringify({...fixture(), experiences:[app]}));
  };
  save('./browser/kiosk.mjs');
  writeFileSync(join(owner, 'browser/kiosk.mjs'), 'export default () => <div/>;');
  await main(root, {check:false});
  const loaders = join(root, 'frontend/src/composition/generated/loaders.mjs');
  const before = readFileSync(loaders, 'utf8');
  expect(before).toContain('homeline/browser/kiosk.mjs');
  renameSync(join(owner, 'browser/kiosk.mjs'), join(owner, 'browser/station.mjs'));
  await expect(main(root, {check:true})).rejects.toThrow(/kiosk\.mjs/);
  save('./browser/station.mjs');
  await expect(main(root, {check:true})).rejects.toThrow(/unapproved entry.*station/);
  await expect(main(root, {check:false})).rejects.toThrow(/unapproved entry.*station/);
  expect(readFileSync(loaders, 'utf8')).toBe(before);
});

it('only deletes obsolete inventoried artifacts and never follows inventory traversal', async () => {
  const files = emit({experiences:[],features:[]});
  await publish(root, files, {check:false});
  const inventory = join(root,'shared/registration/generated/inventory.json');
  const obsolete = 'shared/registration/generated/obsolete.mjs';
  const other = 'shared/registration/generated/keep.mjs';
  for (const path of [obsolete, other]) writeFileSync(join(root,path),files.get('shared/registration/generated/catalog.mjs'));
  const prior = JSON.parse(readFileSync(inventory,'utf8'));
  prior.files.push(obsolete, '../outside.mjs');
  writeFileSync(inventory,JSON.stringify(prior));
  await expect(publish(root,files,{check:false})).rejects.toThrow(/invalid registration artifact/i);
  expect(existsSync(join(root,obsolete))).toBe(true);
  prior.files.pop();
  writeFileSync(inventory,JSON.stringify(prior));
  await expect(publish(root,files,{check:true})).rejects.toThrow(/stale/);
  await publish(root,files,{check:false});
  expect(existsSync(join(root,obsolete))).toBe(false);
  expect(existsSync(join(root,other))).toBe(true);
});

it('restores prior bytes if a later replacement fails', async () => {
  const original = emit(resolve(records,options));
  await publish(root,original,{check:false});
  rename.mockImplementationOnce((await vi.importActual('node:fs/promises')).rename)
    .mockRejectedValueOnce(new Error('simulated swap error'));
  await expect(publish(root,emit({experiences:[],features:[]}),{check:false})).rejects.toThrow(/swap error/);
  await publish(root,original,{check:true});
});

it('keeps the Fitness facade local and retires its generated bindings with its owner', async () => {
  const owner = join(root, '__app_modules/wellness/fitness');
  mkdirSync(join(owner, 'browser'), {recursive:true});
  writeFileSync(join(owner, 'browser/index.js'), "export const Game = {};");
  const launch = {...fixture().experiences[2].launch, entry:{file:'./browser/index.js', exported:'Game'},
    key:'fitness:game', modes:['fitness'], aliases:['demo-item'], appContainer:false};
  delete launch.placeholder;
  const app = {id:'fitness:game', label:'Game', feature:null, launch};
  const save = () => writeFileSync(join(owner, 'manifest.yaml'),
    stringify({owner:'fitness', experiences:[app], features:[]}));
  save();
  await main(root, {check:false});
  const local = join(owner, 'browser/generated/fitness.mjs');
  expect(readFileSync(local, 'utf8')).toContain('fitness:game');
  for (const file of ['launches', 'widgets', 'widgetGroups', 'loaders', 'directory'])
    expect(readFileSync(join(root, 'frontend/src/composition/generated/' + file + '.mjs'), 'utf8')).not.toContain('fitness');
  launch.appContainer = true;
  save();
  await expect(main(root, {check:false})).rejects.toThrow(/unapproved entry/);
  rmSync(join(owner, 'manifest.yaml'));
  await main(root, {check:false});
  expect(existsSync(local)).toBe(false);
});

it.each(['icon', 'participant'])('refuses a cached app entry as an eager %s import', async role => {
  const owner = join(root, '__app_modules/household/homeline');
  mkdirSync(join(owner, 'browser'), {recursive:true});
  writeFileSync(join(owner, 'browser/kiosk.mjs'), 'export default () => <div/>;');
  const app = fixture().experiences[2];
  app.launch.entry = {file:'./browser/kiosk.mjs', exported:'default'};
  delete app.widget;
  const web = {...fixture().experiences[0], entry:app.launch.entry};
  if (role === 'icon') app.icon = app.launch.entry;
  else app.launch.participant = app.launch.entry;
  writeFileSync(join(owner, 'manifest.yaml'),
    stringify({...fixture(), experiences:[web, app]}, {aliasDuplicateObjects:false}));
  await expect(main(root, {check:false})).rejects.toThrow(new RegExp(role + '.*unapproved entry'));
});
