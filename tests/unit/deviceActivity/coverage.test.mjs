// @vitest-environment dayside-dom
import React from 'react';
import { beforeAll, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { resolve, basename, dirname, join } from 'node:path';
import { browserRoutesFromSource } from '../../../frontend/scripts/browser-route-inventory.mjs';
import { hasReplay } from './replayEvidence.mjs';
import { APP_REGISTRY } from '../../../frontend/src/lib/appRegistry.js';
import { SCREEN_APP_IDS } from '../../../__capabilities/screen-host/portable/appIds.mjs';
import { GAME_REGISTRY } from '../../../__app_modules/learning/piano/browser/gameRegistry.js';
import { EXPERIENCE_REGISTRY } from '../../../__app_modules/games/party-games/browser/app/experienceRegistry.js';
import { PARTY_GAMES_HOST_REGISTRY } from '../../../__app_modules/games/party-games/browser/surfaces/hostPresenterRegistry.js';
import { GAMING_PRESENTERS } from '../../../frontend/src/composition/gaming/presenterRegistry.js';
import { VIEW_MODES } from '../../../frontend/src/composition/screens/widgets/artModes.js';
import { PianoActivity } from '../../../__app_modules/learning/piano/browser/PianoActivity.jsx';
import { openPianoContent, openPianoCourseLesson } from '../../../__app_modules/learning/piano/browser/PianoKiosk/pianoContentOpen.js';
import { ACTIVITY_RENDERERS, schoolHostActivity } from '../../../__app_modules/learning/school/browser/activities/SchoolActivityHost.jsx';
import { definitionFor } from '../../../shared/contracts/device-activity/registry.mjs';
import { RouteActivity, DeviceStatePublisher } from '../../../__capabilities/screen-host/browser/publishers.mjs';
import { project } from '../../../__backend/src/3_applications/devices/services/DeviceActivityProjection.mjs';
import { exercise } from './roundTrip.jsx';

const read = path => readFileSync(path,'utf8');
const contract = name => JSON.parse(read('shared/contracts/device-activity/'+name+'.json'));
const rows = contract('coverage');
const tracked = execFileSync('git',['ls-files','-z'],{encoding:'utf8',maxBuffer:16*1024*1024}).split('\0');
const bytes = value => Buffer.byteLength(JSON.stringify(value));

function inventory() {
  const missing = [];
  function check(owner,ids,source) {
    expect(ids.length,owner).toBeGreaterThan(0);
    for (const id of ids) {
      if (!rows.some(r=>r.owner===owner && r.id===id && (!source || r.source===source))) missing.push([owner,id,source]);
    }
  }
  check('launcher',Object.keys(APP_REGISTRY));
  check('launcher',SCREEN_APP_IDS);
  check('piano-games',Object.keys(GAME_REGISTRY));
  check('party-games',Object.keys(EXPERIENCE_REGISTRY));
  check('party-games',Object.keys(GAMING_PRESENTERS));
  check('party-controller',Object.keys(PARTY_GAMES_HOST_REGISTRY));
  check('art',VIEW_MODES.map(mode=>mode.name));
  const school = Object.keys(ACTIVITY_RENDERERS);
  expect(school.length).toBeGreaterThan(0);
  for (const id of school) {
    const row = rows.find(r=>r.schoolActivity===id || (r.owner==='school' && r.id===id));
    if (!row) missing.push(['school',id]);
    else if (row.emitter==='SchoolActivityHost') expect(schoolHostActivity(id)?.schema,id).toBe(row.schema);
    else expect(schoolHostActivity(id),id).toBeNull();
  }
  const main = resolve('frontend/src/main.jsx');
  const observed = browserRoutesFromSource(read(main),main);
  expect(observed.opaque).toEqual([]);
  check('route',observed.routes.map(route=>route.path));
  for (const [owner,pattern] of [
    ['android',/^(?:__capabilities\/[^/]+|__app_modules\/[^/]+\/[^/]+)\/android\/([^/]+)\/capability\.yml$/],
    ['devices',/adapters\/devices\/(\w+(?:Adapter|Launcher|Probe))\.mjs$/],
    ['piano',/PianoKiosk\/modes\/(\w+)\/\1\.jsx$/],
  ]) {
    const paths = tracked.filter(path=>pattern.test(path));
    expect(paths.length,owner).toBeGreaterThan(0);
    for (const path of paths) check(owner,[path.match(pattern)[1]],path);
  }
  // Hooks that own the shared publisher implementation are not entry points.
  const hooks = ['useLearningActivity.js','useReadingActivity.js','useDeviceActivity.js'];
  const emitters = execFileSync('git',['grep','-El',
    '(useDeviceActivity|registerActivity|useLearningActivity|useReadingActivity|usePianoActivity|usePianoPractice)[[:space:]]*[(]',
    '--', ...['__app_modules','__capabilities','frontend/src'].flatMap(root=>
      ['jsx','js','mjs'].map(ext=>root+'/**/*.'+ext)),
  ],{encoding:'utf8'}).trim().split('\n').filter(path=>!/[.](test|spec)[.]/.test(path));
  expect(emitters.length).toBeGreaterThan(0);
  for (const path of emitters) {
    if (hooks.includes(path.split('/').at(-1))) continue;
    if (!rows.some(r=>r.emitter && (r.source===path || r.emitterSource===path))) missing.push(path);
  }
  return missing;
}

// Use a fixed allowlist, never test paths supplied by the matrix. The child
// runs no coverage test, and a failing producer aborts this gate.
// They take about 45 s on an idle laptop and twice that on a busy one. The
// limit only ends a hung run, so it stays far above both.
const PRODUCERS_MS = 300_000;
function runProducers() {
  const files = ['agenda','browser','external','fitness','interrupt','learning',
    'phone','pianoArt','school','slideshow'].map(name=>
      'tests/unit/deviceActivity/'+name+'.test.'+(name==='phone'?'mjs':'jsx'));
  const dir = mkdtempSync(join(tmpdir(),'activity-coverage-'));
  try {
    const vitest = dirname(createRequire(import.meta.url).resolve('vitest/package.json'));
    execFileSync(process.execPath,[join(vitest,'vitest.mjs'),'run',
      '--config','tests/_infrastructure/config/vitest.config.mjs','--maxWorkers=3',...files],{
      env:{...process.env,ACTIVITY_EVIDENCE_DIR:dir},timeout:PRODUCERS_MS,maxBuffer:4*1024*1024,
    });
    return new Map(files.map(file=>[file,read(join(dir,basename(file)+'.jsonl')).trim()
      .split('\n').map(line=>JSON.parse(line))]));
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
}

let evidence;
beforeAll(()=>{evidence=runProducers();},PRODUCERS_MS+10_000);
it('coverage contract',()=>{
  const unclassifiedEntrypoints = inventory();
  expect(new Set(rows.map(row=>row.owner+'/'+row.id)).size).toBe(rows.length);
  const pendingOwners = rows.filter(r=>!tracked.includes(r.source) ||
    ('reason' in r ? !r.reason.trim() : !r.emitter || !r.transport || (r.schema!=='status' && !definitionFor({...r,version:1})) || r.status!=='verified'));

  const missingReplayEvidence = rows.filter(r=>!r.reason && (
    !tracked.includes(r.test) || (r.emitterSource && !tracked.includes(r.emitterSource))
    || !hasReplay(r,evidence.get(r.test),EXPERIENCE_REGISTRY)));
  expect(unclassifiedEntrypoints).toEqual([])
  expect(pendingOwners).toEqual([])
  expect(missingReplayEvidence).toEqual([])
});

it('requires native lifecycle producers for both replay captures',()=>{
  const java = name=>read(tracked.find(path=>path.endsWith('/'+name+'Test.java')));
  const producer = java('DeviceActivities');
  expect(producer).toContain('windows.onActivityPaused(');
  for (const wire of ['phone-wire.json','window-wire.json']) expect(producer).toContain('build/'+wire);
  expect(java('NativeActivityObserver')).toContain('build/phone-samples.json');
  expect(java('CarObservation')).toContain('car-window.json');
});

it('rejects fixture-only and unrelated replay in the same suite',()=>{
  const program = rows.find(r=>r.owner==='school' && r.id==='gratitude');
  const drill = rows.find(r=>r.emitter==='GeoQuizRunner');
  const unrelated = evidence.get(program.test).filter(f=>f.name.startsWith('runs geography'));
  expect(hasReplay(drill,unrelated)).toBe(true);
  expect(hasReplay(program,unrelated)).toBe(false);
  const sample = contract('fixtures').activities['learning.session'].valid;
  expect(hasReplay(program,[{name:'distinguishes a school selector',entries:[{schema:sample.schema,...sample.payload}]}])).toBe(false);
});

async function measure(count) {
  const item = {contentId:'film',format:'video'};
  const queue = Array.from({length:count},(_,i)=>({...item,queueItemId:String(i),title:'A'.repeat(1000)}));
  // Run before route churn so both generated identity suffixes have one digit.
  const owner = React.createElement(DeviceStatePublisher,{deviceId:'tv',appId:'app'});
  const reader = {canView:()=>true,canViewItem:()=>true};
  const sizes = {queueBytes:bytes(queue)};
  function capture(service,key) {
    const snapshot = service.current('tv');
    const summary = project(snapshot,reader);
    expect(summary.activities[0].payload.currentItem.contentId).toBe('film');
    sizes[key] = bytes(summary);
  }
  let stop;
  const trace = await exercise(owner,[
    ({registry})=>{stop=registry.registerPlayerSession({player:{getState:()=> 'playing'},queueController:{
      getQueue:()=>queue,getCurrentItem:()=>item,getCurrentIndex:()=>0,
    }});},
    async ({service})=>{
      capture(service,'reconnectBytes');
      await vi.advanceTimersByTimeAsync(5000);
      capture(service,'heartbeatBytes');
    },
    ()=>stop(),
  ]);
  expect(trace.liveIds).toHaveLength(2);
  expect(trace.liveIds).toEqual(trace.reconnectedIds);
  expect(trace.primary).toEqual(['app','film','film','app']);
  const reports = trace.wire.filter(r=>r.activities.length===2);
  expect(reports.length).toBeGreaterThanOrEqual(3);
  sizes.replaceReportBytes = reports.map(bytes);
  return sizes;
}

it('keeps summary bytes independent of queue size',async()=>{
  const small = await measure(3);
  const large = await measure(350);
  const summaryBytesLargeQueue = large.reconnectBytes;
  const summaryBytesSmallQueue = small.reconnectBytes;
  expect(summaryBytesLargeQueue).toBe(summaryBytesSmallQueue)
  expect(large.queueBytes).toBeGreaterThanOrEqual(350000);
  expect(large.replaceReportBytes).toEqual(small.replaceReportBytes);
  expect(large.heartbeatBytes).toBe(small.heartbeatBytes);
  expect({small,large}).toEqual(contract('measurements'));
});

it('replays the actual app IDs declared by route wrappers and checks delegated hosts',async()=>{
  const main = read('frontend/src/main.jsx');
  const file = 'frontend/src/composition/generated/Routes.jsx';
  const routes = existsSync(file) ? main + '\n' + read(file) : main;
  const hosts = {AppContainer:'AppDirectRoute',MediaActivity:'MediaApp',PianoActivity:'PianoApp',
    DeviceStatePublisher:'FitnessApp',ScreenSessionPublishers:'ScreenRoute'};
  expect(main).toMatch(/function ScreenRoute\(\{ screenId \} = \{\}\) \{[^]*?<ScreenRenderer screenId=\{screenId\}/);
  const ids = new Set();
  for (const row of rows.filter(r=>r.owner==='route' && r.emitter)) {
    const line = routes.split('\n').find(l=>l.includes('path="'+row.id+'"') && l.includes('<Route '));
    expect(line,row.id).toBeTruthy();
    if (row.emitter==='RouteActivity') {
      const delegated = { '/': 'LauncherApp' };
      const component = delegated[row.id];
      if (component) expect(line).toContain('<StationEntry');
      const host = component ? main.split('\n').find(l=>l.includes('<'+component+' />')) : line;
      const id = host.match(/<RouteActivity appId="([^"]+)"/)?.[1];
      expect(id,row.id).toBeTruthy();
      if (component) expect(id).toBe('root');
      if (row.id === '/instruct' || row.id.startsWith('/school/teacher')) {
        expect(line).toContain('<AuthGate app="instruct" scopedOnly>');
        expect(id).toBe('instruct');
      }
      expect(row.schema).toBe('app.running');
      ids.add(id);
    } else expect(line).toContain('<'+hosts[row.emitter]);
  }
  const route = appId=>React.createElement(RouteActivity,{key:appId,deviceId:'tv',appId});
  const [first,...others] = ids;
  const trace = await exercise(route(first),others.map(id=>({view})=>view.rerender(route(id))));
  expect(trace.primary).toEqual([...ids]);
  for (const frame of trace.frames) expect(frame.activities).toHaveLength(1);
});

it('maps remote launches to registered kiosk destinations and replays the mode host',async()=>{
  const piano = read('__app_modules/learning/piano/browser/PianoApp.jsx');
  const modes = Array.from(piano.matchAll(/<Route path="([^"]+)"/g),m=>m[1].replace(/\/\*$/,''))
    .filter(k=>!['lessons','test','*','',':pianoId'].includes(k));
  expect(modes.length).toBeGreaterThan(0);
  for (const mode of modes) {
    expect(rows.some(r=>r.owner==='piano' && r.id.toLowerCase()===mode),mode).toBe(true);
  }
  const routes = [];
  const options = {basePath:'/piano',navigate:path=>routes.push(path.split('/')[2])};
  expect(openPianoContent({...options,contentId:'hymn:12'})).toBe(true);
  expect(openPianoCourseLesson({...options,courseId:'21',lessonId:'plex:7'})).toBe(true);
  expect(routes).toEqual(['sheetmusic','videos']);
  expect(modes).toEqual(expect.arrayContaining(routes));
  const office = rows.find(r=>r.owner==='piano' && r.id==='office');
  expect((await GAME_REGISTRY['sheet-music'].component()).default.name).toBe('OfficeSheetMusic');
  expect(read(office.source)).toContain('<NotationScore ');
  expect(read(rows.find(r=>r.id==='SheetMusic').source)).toContain('<ScorePlayer ');
  expect(office.emitter).toBe('ScorePlayer');
  const kiosk = mode=>React.createElement(React.Fragment,null,
      React.createElement(DeviceStatePublisher,{deviceId:'tv'}),React.createElement(PianoActivity,{mode}));
  const trace = await exercise(kiosk(modes[0]),modes.slice(1).map(mode=>({view})=>view.rerender(kiosk(mode))));
  expect(trace.frames.map(f=>f.activities[0].payload.mode)).toEqual(modes);
});
