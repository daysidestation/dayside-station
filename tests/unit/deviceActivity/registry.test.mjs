import { it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { register, validate, validateReport, selectPrimary, readSnapshot, definitions } from '../../../shared/contracts/device-activity/registry.mjs';
import { contexts, progressKinds, contextFor, registerContext } from '../../../shared/contracts/device-activity/contexts.mjs';
import { SCREEN_APP_IDS } from '../../../__capabilities/screen-host/portable/appIds.mjs';

const load = file => JSON.parse(readFileSync('shared/contracts/device-activity/' + file));
const snapshot = (...activities) => ({ version:1, deviceId:'device', revision:0, observedAt:0, activities });
const app = { id:'known', schema:'app.running', version:1, primary:false, label:'App', payload:{appId:'demo'} };
const readKeys = mixed => readSnapshot(mixed).activities.map(a => a.id);
const preferred = entry => entry.progress.filter(p => p.preferred).map(p => p.key);

it('registry contract', () => {
  const fixtures = load('fixtures.json');
  for (const d of definitions) {
    expect(validate(d.valid), d.schema).toBe(true);
    expect(validate(d.invalid), d.schema).toBe(false);
    expect(fixtures.activities[d.schema]).toEqual({valid:d.valid, invalid:d.invalid});
  }
  const duplicate = definitions[0];
  expect(() => register(duplicate)).toThrow();
  const workout = fixtures.activities['fitness.workout'].valid;
  expect(preferred(workout)).toEqual(['elapsed']);
  expect(validate({...workout, progress:workout.progress.map(p => ({...p,preferred:true}))})).toBe(false);
  const mixed = snapshot({...app, contexts:[{schema:'unknown'}]}, {...app,id:'bad',payload:{}},
    {...app,id:'future',version:2,payload:{secret:true}});
  expect(readKeys(mixed)).toEqual(['known','future']);
  const [known,future] = readSnapshot(JSON.stringify(mixed)).activities;
  expect(known.contexts).toEqual([]);
  expect(future.payload).toEqual({});
  register({...duplicate,schema:'synthetic',validate:p => p.count === 0});
  expect(validate({...app,schema:'synthetic',payload:{count:0}})).toBe(true);
});

it('checks every context and progress fixture against its host', () => {
  const {activities} = load('fixtures.json');
  for (const d of contexts) {
    const host = d.hosts[0] === '*' ? app : activities[d.hosts[0]].valid;
    expect(validate({...host,contexts:[d.valid]}),d.schema).toBe(true);
    expect(validate({...host,contexts:[d.invalid]}),d.schema).toBe(false);
    if (d.cardinality === 'one') expect(validate({...host,contexts:[d.valid,d.valid]})).toBe(false);
    if (!d.hosts.includes('*') && !d.hosts.includes(app.schema)) expect(validate({...app,contexts:[d.valid]})).toBe(false);
  }
  for (const d of progressKinds) {
    expect(validate({...app,progress:[d.valid]}),d.kind).toBe(true);
    expect(validate({...app,progress:[d.invalid]}),d.kind).toBe(false);
  }
});

it('rejects malformed reports and preserves independent remote links', () => {
  const child = {...app,id:'child',parentId:app.id};
  expect(() => validateReport(snapshot(app,app))).toThrow();
  expect(() => validateReport(snapshot({...app,parentId:'child'},child))).toThrow();
  expect(() => validateReport(snapshot({...app,payload:{}}))).toThrow();
  expect(validate({...app,audience:{people:[{id:'a',guest:true,name:'Name',role:'player'}]}})).toBe(false);
  const links = [{kind:'mirrors',deviceId:'other',activityId:'gone'}];
  expect(validateReport(snapshot({...app,links})).activities[0].links).toEqual(links);
  expect(() => validateReport({...snapshot(),status:{audio:{channels:['invalid']}}})).toThrow();
});

it('resolves conflicting and absent primaries deterministically', () => {
  const studio = {...app,id:'studio',schema:'piano.studio',payload:{recording:false},focused:true};
  const foreground = {...app,foreground:true};
  const recent = {...app,id:'recent',activatedAt:500};
  const primary = entries => selectPrimary(entries).filter(a => a.primary).map(a => a.id);
  expect(primary([])).toEqual([]);
  expect(primary([recent,foreground,studio])).toEqual(['studio']);
  expect(primary([recent,foreground])).toEqual(['known']);
  expect(primary([recent,app])).toEqual(['recent']);
  expect(primary([studio,app].map(a => ({...a,focused:false,primary:true})))).toEqual(['known']);
});

it('tracks launchers, routes and game manifests', () => {
  const rows = load('coverage.json');
  for (const row of rows) {
    expect(existsSync(row.source),row.source).toBe(true);
    expect(row.reason || (row.owner && row.schema && row.transport && row.emitter && row.test)).toBeTruthy();
  }
  const ids = owner => rows.filter(r => r.owner === owner).map(r => r.id);
  expect(ids('launcher')).toEqual(expect.arrayContaining(SCREEN_APP_IDS));
  const android = '__platforms/android/capabilities';
  for (const name of readdirSync(android)) {
    if (existsSync(android + '/' + name + '/capability.yml')) expect(ids('android')).toContain(name);
  }
  for (const name of readdirSync('__backend/src/1_adapters/devices')) {
    if (/(Adapter|Launcher|Probe)\.mjs$/.test(name)) expect(ids('devices')).toContain(name.slice(0,-4));
  }
  const presenters = readFileSync('frontend/src/composition/gaming/presenterRegistry.js','utf8');
  for (const [,id] of presenters.matchAll(/^  '([\w-]+)':/gm)) expect(ids('party-games')).toContain(id);
  const controllers = readFileSync(rows.find(r => r.owner === 'party-controller').source,'utf8');
  for (const [,id] of controllers.matchAll(/^  '?([\w-]+)'?: Object.freeze/gm)) expect(ids('party-controller')).toContain(id);
  for (const owner of ['piano-games','party-games','route']) {
    const source = rows.find(r => r.owner === owner).source;
    const pattern = owner === 'route' ? /<Route path="([^"]+)"/g : /^  '?([\w-]+)'?: \{/gm;
    for (const [,id] of readFileSync(source,'utf8').matchAll(pattern)) expect(ids(owner)).toContain(id);
  }
});

it('keeps clocks independent across paused playback and a live feed', () => {
  const {activities, progress, contexts} = load('fixtures.json');
  const movie = activities['media.playback'].valid;
  const lesson = {...movie,payload:{...movie.payload,state:'paused'},
    progress:[{...progress.elapsed.valid,advancing:false},progress.countdown.valid]};
  const camera = {...app, payload:{appId:'webcam'},contexts:[
    {...contexts.completion.valid,payload:{kind:'live'}},
    {...contexts.attention.valid,payload:{activityId:app.id,reason:'auto-close',deadline:5000}},
  ]};
  const result = readSnapshot(validateReport(snapshot(lesson,camera)));
  expect(result.activities).toEqual([lesson,camera]);
  expect(result.activities[1].progress).toBeUndefined();
});

it('keeps a valid sibling when reading cyclic or malformed entries', () => {
  const loop = [{...app,id:'a',parentId:'b'},{...app,id:'b',parentId:'a'}];
  const bad = {...app,id:'bad',contexts:[{schema:'segment',version:1,payload:{}}]};
  expect(readKeys(snapshot(...loop,bad,{...app,primary:undefined}))).toEqual(['known']);
  expect(readSnapshot(snapshot()).activities).toEqual([]);
});

it('resolves context versions independently and rejects duplicate pairs', () => {
  const first = contexts[0];
  const second = {...first,version:2,validate:p => p.phase === 'ready'};
  for (const hosts of [undefined,[],[null],'*']) {
    expect(()=>registerContext({...second,hosts})).toThrow(/Invalid context/);
  }
  registerContext(second);
  expect(() => registerContext({...first})).toThrow(/Duplicate/);
  expect(contextFor(first.valid)).toBe(first);
  expect(contextFor({...first.valid,version:2})).toBe(second);
  expect(contextFor({...first.valid,version:'2'})).toBeUndefined();
  expect(validate({...app,contexts:[first.valid]})).toBe(true);
  expect(validate({...app,contexts:[{...first.valid,version:2}]})).toBe(false);
});

it('discards malformed link kinds without coercion or loss of a valid sibling', () => {
  const broken = [['interrupts'],{toString:null}].map((kind,i) => ({
    ...app,id:'bad-' + i,links:[{kind,deviceId:'other',activityId:'movie'}],
  }));
  expect(readKeys(snapshot(...broken,app))).toEqual(['known']);
  for (const entry of broken) expect(validate(entry)).toBe(false);
});

it.each(load('reader-cases.json'))('reader parity – $name', c => {
  const result = readSnapshot(JSON.stringify(c.snapshot));
  expect(result.activities.map(a=>a.id)).toEqual(c.expectedIds);
  expect(result.activities.find(a=>a.primary)?.id ?? null).toBe(c.expectedPrimaryId);
  for (const [id,label] of Object.entries(c.labels)) {
    const row = result.activities.find(a => a.id === id);
    expect(row).toEqual({id,label,schema:row.schema,version:row.version,primary:id === c.expectedPrimaryId,payload:{}});
  }
});
