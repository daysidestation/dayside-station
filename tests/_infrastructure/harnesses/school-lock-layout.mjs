#!/usr/bin/env node
/** The locked school panel: real keypad and board, made-up children, no household traffic. Pictures go to argv[2]. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import * as sass from 'sass';
import { chromium } from 'playwright';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const outDir = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'school-lock-'));
const S = './__app_modules/learning/school/browser';
const entry = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import Keypad from '${S}/selfService/Keypad.jsx';
import {SchoolActivityFrame} from '${S}/portal/SchoolActivityFrame.jsx';
import {SchoolSurfaceProvider} from '${S}/portal/SchoolSurface.jsx';
import {installRootTokens} from './frontend/src/lib/theme/installRootTokens.js';
import '@mantine/core/styles.css';
import Board from '${S}/status/AgendaStatusBoard.jsx';
import '${S}/School.scss';
const kids=[['two','Alex'],['seven','Jamie'],['nine','Robin'],['done','Sam']].map(([id,name])=>({id,name}));
installRootTokens(document);
createRoot(document.getElementById('root')).render(<SchoolSurfaceProvider surfaceId="fixture"><div className="school-app school-app--locked"><main className="school-app__body"><div className="school-lock-split" data-side="left">
<Keypad onSubmit={async()=>({resolved:true})}/>
<SchoolActivityFrame layout="board" className="school-lock-split__board" header={<h2>Today</h2>}><Board kids={kids} day="2026-09-09" onOpenRewards={()=>{}}/></SchoolActivityFrame>
</div></main></div></SchoolSurfaceProvider>);
`;
const api = `
const COUNT={two:2,seven:7,nine:9,done:3}, ok=data=>({ok:true,status:200,data});
const subjects=['math','science','language','music','scripture'];
const unit=i=>({unitId:'u.'+i,subject:subjects[i%5]});
const calls={
 agendaPreview:async id=>ok({entries:[],sections:Array.from({length:COUNT[id]??0},(_,i)=>({subject:unit(i).subject,next:{unitId:unit(i).unitId}}))}),
 boardDay:async()=>ok({learners:[{learnerId:'done',sessions:[0,1,2].map(i=>({...unit(i),outcome:{result:'passed'}}))}]}),
 learnerTerm:async()=>ok({termId:'t',label:'Fall',from:'2026-08-31',to:'2026-12-18',today:'2026-09-09',days:[{studyDay:'2026-09-07',state:'met'},{studyDay:'2026-09-08',state:'partial'}],weeks:[]}),
};
export const schoolApi=new Proxy(calls,{get:(t,k)=>t[k]??(async()=>({ok:false,status:0,data:null}))});
export const createSchoolApi=()=>schoolApi; export const useSchoolApi=()=>schoolApi; export const useScopedSchoolClient=(f,b)=>b??schoolApi;
`;
const stub = contents => () => ({ contents, loader: 'jsx', resolveDir: repo });
const bundle = await build({
  stdin: { contents: entry, loader: 'jsx', resolveDir: repo }, jsx: 'automatic', bundle: true, write: false,
  outdir: '/fixture', format: 'iife', nodePaths: [join(repo, 'frontend/node_modules')],
  alias: { '@shared-contracts': join(repo, 'shared/contracts'), '@': join(repo, 'frontend/src'), react: join(repo, 'frontend/node_modules/react'), 'react-dom': join(repo, 'frontend/node_modules/react-dom') },
  define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env': '{}' }, logLevel: 'silent',
  loader: { '.svg': 'dataurl', '.png': 'dataurl', '.ttf': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.mp3': 'dataurl' },
  external: ['/fonts/*', '/api/*'],
  plugins: [{ name: 'lock-fixture', setup(b) {
    b.onResolve({ filter: /\.svg\?url$/ }, a => ({ path: resolve(dirname(a.importer), a.path.replace('?url', '')) }));
    b.onResolve({ filter: /\/(schoolApi|useSchoolApi)\.js$/ }, () => ({ path: 'api', namespace: 'fixture' }));
    b.onResolve({ filter: /useSchoolRingGates\.js$/ }, () => ({ path: 'gates', namespace: 'fixture' }));
    b.onResolve({ filter: /useSchoolInvalidation\.js$/ }, () => ({ path: 'invalidation', namespace: 'fixture' }));
    b.onResolve({ filter: /useWebSocket\.js$/ }, () => ({ path: 'socket', namespace: 'fixture' }));
    b.onResolve({ filter: /useRewards\.js$/ }, () => ({ path: join(repo, 'tests/_fixtures/school/rewards-fixture.js') }));
    b.onResolve({ filter: /schoolLog\.js$/ }, () => ({ path: 'log', namespace: 'fixture' }));
    b.onLoad({ filter: /^api$/, namespace: 'fixture' }, stub(api));
    b.onLoad({ filter: /^gates$/, namespace: 'fixture' }, stub('export const useSchoolRingGates=()=>async()=>({ok:false,status:0,data:null});'));
    b.onLoad({ filter: /^invalidation$/, namespace: 'fixture' }, stub('export const useSchoolInvalidation=()=>{};'));
    b.onLoad({ filter: /^socket$/, namespace: 'fixture' }, stub('export const useWebSocketSubscription=()=>{};'));
    b.onLoad({ filter: /^log$/, namespace: 'fixture' }, stub('export const schoolLog=new Proxy({},{get:()=>()=>{}});'));
    // Vite's import.meta.glob, for the icon files the school screen reads as text.
    b.onLoad({ filter: /iconRegistry\.js$/ }, ({ path }) => {
      const icons = ['./svg', './svg/generated'].flatMap(folder => {
        const at = join(dirname(path), folder);
        return existsSync(at) ? readdirSync(at).filter(f => f.endsWith('.svg')).map(f => [`${folder}/${f}`, readFileSync(join(at, f), 'utf8')]) : [];
      });
      return { contents: readFileSync(path, 'utf8').replace(/import\.meta\.glob\(.*\);/, `${JSON.stringify(Object.fromEntries(icons))};`), loader: 'js' };
    });
    b.onLoad({ filter: /\.scss$/ }, ({ path }) => ({ contents: sass.compile(path).css, loader: 'css', resolveDir: dirname(path) }));
  } }],
});
const file = end => bundle.outputFiles.find(f => f.path.endsWith(end)).text;
const server = createServer((req, res) => {
  const [type, body] = req.url === '/fixture.js' ? ['application/javascript', file('.js')] : req.url === '/fixture.css' ? ['text/css', file('.css')]
    : ['text/html', '<!DOCTYPE html><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"><style>html,body,#root,.school-app{margin:0;height:100%}body{font-family:"Roboto Condensed",sans-serif}</style><div id="root"></div><script src="/fixture.js"></script>'];
  res.setHeader('Content-Type', type); res.end(body);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const face = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#4a7"/><circle cx="200" cy="200" r="120" fill="#fd9"/></svg>';
  await page.route('**/*', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname.startsWith('/api/v1/static/')) return route.fulfill({ contentType: 'image/svg+xml', body: face });
    return pathname.startsWith('/api/') ? route.fulfill({ status: 404, body: '' }) : route.continue();
  });
  for (const [width, height] of [[1280, 800], [1024, 600], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.goto(origin);
    await page.getByTestId('board-day-done').waitFor({ timeout: 8000 });
    await page.screenshot({ path: join(outDir, `${width}x${height}.png`) });
    const seen = await page.evaluate(() => {
      const box = el => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height, x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }; };
      const rows = [...document.querySelectorAll('.school-status-board__row')].map(row => {
        const q = s => row.querySelector(`.school-status-board__${s}`);
        return { count: box(q('count')), number: box(q('count').firstElementChild), room: box(q('pins-room')), pins: box(q('pins')), face: box(q('rail').querySelector('img')) };
      });
      return { rows, off: box(document.querySelector('.school-selfservice__screen-off')), key: box(document.querySelector('.school-selfservice__key')), pad: box(document.querySelector('.school-selfservice__key').parentElement) };
    });
    const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1.5, `${width}x${height} ${what}: ${a} and ${b}`);
    for (const { count, number, room, pins, face } of seen.rows) {
      near(face.w, face.h, 'the face is round');
      near(number.x, count.x, 'the count is centered'); near(number.y, count.y, 'the count is centered');
      near(pins.x, room.x, 'the discs are centered'); near(pins.y, room.y, 'the discs are centered');
      near(room.l, seen.rows[0].room.l, 'one divider for every child');
      assert.ok(pins.l >= room.l && pins.r <= room.r && pins.t >= room.t && pins.b <= room.b, 'the discs stay in their partition');
    }
    assert.ok(seen.off.h >= seen.key.h - 1, `the screen button is as tall as a key: ${seen.off.h}, ${seen.key.h}`);
    near(seen.off.w, seen.pad.w, 'the screen button is as wide as the pad');
    assert.ok(seen.off.b <= height, 'the screen button is on the screen');
  }
  assert.deepEqual(errors, []);
  console.log(`school lock layout OK: ${outDir}`);
} finally { await browser.close(); server.close(); }
