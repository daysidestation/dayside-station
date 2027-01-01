#!/usr/bin/env node
/**
 * Edges on the Fitness home screen, the workout details and the Bank door, measured in a real browser.
 * Real components and styles, made-up people and workouts, no backend: every
 * request is answered by this file or refused.
 *
 * Run: node tests/_infrastructure/harnesses/fitness-home-layout.mjs [--only=cards,list,suggestions,bank,window,detail] [--out-dir <dir>]
 * Prints one line per check and exits 1 if any fails. Screenshots go to the
 * printed directory.
 */
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { faultsScript } from '../../../__backend/src/1_adapters/devices/pageHands.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const sass = createRequire(join(repo, 'frontend/package.json'))('sass-embedded');
const args = process.argv.slice(2);
const only = args.find(a => a.startsWith('--only='))?.slice('--only='.length).split(',');
const has = section => !only || only.includes(section);
const wanted = args.includes('--out-dir') ? resolve(args[args.indexOf('--out-dir') + 1]) : null;
if (wanted) mkdirSync(wanted, { recursive: true });
const outDir = wanted ?? mkdtempSync(join(tmpdir(), 'fitness-home-'));

const entry = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { MemoryRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import '@mantine/core/styles.css';
import './__app_modules/wellness/fitness/browser/FitnessApp.scss';
import './__capabilities/screen-host/browser/panels/PanelRenderer.css';
import FitnessFrame from './__app_modules/wellness/fitness/browser/player/frames/FitnessFrame.jsx';
import FitnessModuleContainer from './__app_modules/wellness/fitness/browser/player/FitnessModuleContainer.jsx';
import FitnessMomentum from './__app_modules/wellness/fitness/browser/widgets/FitnessMomentum/FitnessMomentum.jsx';
import FitnessSessionsWidget from './__app_modules/wellness/fitness/browser/widgets/FitnessSessionsWidget/FitnessSessionsWidget.jsx';
import FitnessSessionDetailWidget from './__app_modules/wellness/fitness/browser/widgets/FitnessSessionDetailWidget/FitnessSessionDetailWidget.jsx';
import FitnessChart from './__app_modules/wellness/fitness/browser/widgets/FitnessChart/FitnessChart.jsx';
import SuggestionCard from './__app_modules/wellness/fitness/browser/widgets/FitnessSuggestionsWidget/SuggestionCard.jsx';
import './__app_modules/wellness/fitness/browser/widgets/FitnessSuggestionsWidget/FitnessSuggestionsWidget.scss';
import { getWidgetRegistry } from './__capabilities/screen-host/browser/widgets/registry.js';
import { useHomePadNav } from './__app_modules/wellness/fitness/browser/lib/homePadNav/useHomePadNav.js';
import { FitnessRewardsContext } from 'fixture:rewards';

const theme = {
  '--screen-panel-bg': 'rgba(255, 255, 255, 0.06)', '--screen-panel-radius': '12px', '--screen-panel-padding': '1rem',
  '--screen-panel-border': '1px solid rgba(255, 255, 255, 0.12)', '--screen-font-color': '#e0e0e0',
};
const root = createRoot(document.getElementById('root'));
const App = ({ children }) => (
  <MantineProvider defaultColorScheme="dark"><MemoryRouter>
    <div className="fitness-app-container"><div className="fitness-app-viewport">
      <FitnessFrame nav={<nav style={{ position: 'absolute', width: '4rem', height: '100%', background: '#111' }} />}>
        <div className="fitness-main-content">{children}</div>
      </FitnessFrame>
    </div></div>
  </MemoryRouter></MantineProvider>
);
const Widget = ({ basis, grow = 0, children }) => (
  <div className="screen-widget" style={{ flexGrow: grow, flexShrink: 1, flexBasis: basis }}>{children}</div>
);
window.picked = [];
const PadHome = ({ children }) => { const ref = React.useRef(null); useHomePadNav({ rootRef: ref, active: true }); return <div ref={ref} style={{ display: 'contents' }}>{children}</div>; };
window.renderHome = ({ view, selectable = [] }) => flushSync(() => root.render(<App><PadHome><div className="screen-app">
  <FitnessRewardsContext.Provider value={{ view, loading: false, selectable }}>
    <div className="screen-root" style={{ ...theme, width: '100%', height: '100%', boxSizing: 'border-box', gap: '1rem', padding: '1rem' }}>
      <div className="screen-area" style={{ flexDirection: 'column', gap: '0.5rem', flex: '0 1 33%' }}>
        <Widget basis="80%"><FitnessSessionsWidget /></Widget>
        <Widget basis="20%"><div /></Widget>
      </div>
      <div className="screen-area" style={{ flexDirection: 'column', gap: '0.5rem', flex: '0 1 66%' }}>
        <div style={{ flex: '0 0 366px' }} />
        <Widget basis="0%" grow={1}><FitnessMomentum /></Widget>
      </div>
    </div>
  </FitnessRewardsContext.Provider>
</div></PadHome></App>));
getWidgetRegistry().register('fitness:chart', FitnessChart);
window.renderDetail = id => flushSync(() => root.render(<App><div style={{ position: 'absolute', inset: '0 0 0 33%', padding: '1rem' }}><FitnessSessionDetailWidget key={id} sessionId={id} /></div></App>));
window.renderSuggestions = list => flushSync(() => root.render(<App><div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 194px)', gap: 12, padding: 24 }}>{list.map((suggestion, i) => <SuggestionCard key={i} suggestion={suggestion} />)}</div></App>));
window.renderBank = () => flushSync(() => root.render(<App><FitnessModuleContainer moduleId="fitness:bank" /></App>));
`;

// What the components read, by file name: the harness supplies it instead.
const stubs = {
  useScreenData: 'export const useScreenData = () => window.fixtureSessions; export const useScreenDataRefetch = () => () => {};',
  useScreen: 'const s = { replace: () => ({ revert() {} }), restore() {}, getNode: () => null }; export const useScreen = () => s;',
  useFitnessScreen: 'const s = { roster: window.fixtureRoster, householdLabel: "Example Family", compareWeeks: 4, zoneRingRates: { active: 1, warm: 2, hot: 3, fire: 5 }, setScrollToDate() {}, setSelectedSessionId(id) { window.picked.push(id); } }; export const useFitnessScreen = () => s;',
  useRewardEpisodes: 'export const useRewardEpisodes = () => ({ byChild: {}, refresh() {} });',
  RewardEpisodeFlow: 'export default () => null;',
  RewardCollection: 'export const RewardCollection = () => null; export default RewardCollection;',
  FitnessSidebar: 'export default () => null;',
  FitnessContext: 'export const useOptionalFitnessContext = () => ({ userCollections: { all: [] } }); export const useFitnessContext = useOptionalFitnessContext; export const useFitness = useOptionalFitnessContext; export const useFitnessSelector = () => ({}); export const shallowEqualSelection = Object.is;',
  useIdentity: 'const i = { registerIdentify: () => new Promise(() => {}), clearUnlock() {}, unlockState: "idle" }; export const useIdentity = () => i; export const useOptionalIdentity = () => i;',
  marketApi: 'const never = () => new Promise(() => {}); export const marketApi = new Proxy({}, { get: () => never }); export const waitForIntent = never;',
  Logger: 'const l = { child: () => l, debug() {}, info() {}, warn() {}, error() {}, sampled() {} }; export default () => l; export const getLogger = () => l; export const getRecentEvents = () => []; export const flushLogs = async () => {}; export const getConfig = () => ({}); export const getLogDeviceId = () => "fixture";',
};
const bundle = await build({
  stdin: { contents: entry, loader: 'jsx', resolveDir: repo, sourcefile: 'fitness-home.jsx' },
  jsx: 'automatic', bundle: true, write: false, outdir: '/fixture', format: 'iife',
  nodePaths: [join(repo, 'frontend/node_modules')],
  alias: { '@shared-contracts': join(repo, 'shared/contracts'), '@': join(repo, 'frontend/src'), react: join(repo, 'frontend/node_modules/react'), 'react-dom': join(repo, 'frontend/node_modules/react-dom') },
  define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env.MODE': '"test"', 'import.meta.env.DEV': 'false' },
  loader: { '.woff': 'dataurl', '.woff2': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl', '.jpg': 'dataurl', '.mp3': 'dataurl' },
  logLevel: 'error',
  plugins: [{ name: 'fitness-home', setup(b) {
    const js = contents => ({ contents, loader: 'jsx', resolveDir: join(repo, 'frontend') });
    b.onResolve({ filter: /^fixture:rewards$|WorkoutCoinCeremony\.jsx$/ }, () => ({ path: 'rewards', namespace: 'rewards' }));
    b.onLoad({ filter: /.*/, namespace: 'rewards' }, () => js('import React from "react"; export const FitnessRewardsContext = React.createContext({});'));
    b.onResolve({ filter: new RegExp(`/(${Object.keys(stubs).join('|')})\\.jsx?$`) }, ({ path }) => ({ path: path.split('/').pop().replace(/\.jsx?$/, ''), namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => js(stubs[path]));
    // The app's module list pulls in every game: only the Bank is needed here.
    b.onResolve({ filter: /^\.\.\/index\.js$/ }, ({ importer }) => importer.endsWith('FitnessModuleContainer.jsx') ? { path: 'modules', namespace: 'modules' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'modules' }, () => ({ ...js('import Bank, { manifest } from "./__app_modules/wellness/fitness/browser/widgets/Bank/index.jsx"; export const getModule = () => Bank; export const getModuleManifest = () => manifest;'), resolveDir: repo }));
    b.onLoad({ filter: /\.scss$/ }, async ({ path }) => ({
      contents: (await sass.compileAsync(path, { logger: sass.Logger.silent, loadPaths: [join(repo, 'frontend/node_modules')] })).css, loader: 'css', resolveDir: dirname(path),
    }));
  } }],
});
const file = ext => bundle.outputFiles.find(f => f.path.endsWith(ext)).text;
const js = file('.js'), css = file('.css');
const server = createServer((req, res) => {
  const send = (type, body) => { res.setHeader('Content-Type', type); res.end(body); };
  if (req.url === '/') return send('text/html', '<!doctype html><link rel="stylesheet" href="/fonts/ui/ui.css"><link rel="stylesheet" href="/b.css"><body style="margin:0;background:#000"><div id="root"></div><script src="/b.js"></script>');
  if (req.url === '/b.js') return send('application/javascript', js);
  if (req.url === '/b.css') return send('text/css', css);
  // Text widths decide these checks, so the page uses the app's own font files.
  if (/^\/fonts\/ui\/[\w.-]+$/.test(req.url)) return send(req.url.endsWith('.css') ? 'text/css' : 'font/woff2', readFileSync(join(repo, 'frontend/public', req.url)));
  const detail = /^\/api\/v1\/fitness\/sessions\/([\w:-]+)$/.exec(decodeURIComponent(req.url));
  if (detail && details[detail[1]]) return send('application/json', JSON.stringify(details[detail[1]]));
  return send('image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#556"/></svg>');
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

// Thursday 31 December 2026: the four weeks start 7, 14, 21 and 28 December.
const NOW = new Date(2026, 11, 31, 12).getTime();
const DAY = 86_400_000;
const people = ['a', 'b', 'c', 'd', 'e'].map((k, i) => ({ id: `person-${k}`, name: `Person ${k.toUpperCase()}`, rings: 780 - i * 150 }));
const sessions = Array.from({ length: 24 }, (_, i) => {
  const at = NOW - i * DAY - 3_600_000;
  const d = new Date(at);
  return {
    sessionId: `s${i}`, startTime: at, durationMs: 1_800_000, totalRings: 900,
    date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    media: { primary: { title: `Workout ${i}`, showTitle: 'Example Show', contentId: `plex:${i}`, grandparentId: `${i}` } },
    participants: Object.fromEntries(people.map(p => [p.id, { displayName: p.name, rings: p.rings, zoneMinutes: { active: 10, warm: 8, hot: 5, fire: 2 } }])),
  };
});
// A workout the recorder left for 7 minutes, and a plain one with a long description.
const START = NOW - 7_200_000, RESUMED = START + 634_000;
const TICKS = 432, pair = ['person-a', 'person-b'];
const rideSeries = Object.fromEntries(pair.flatMap((id, n) => [
  [`${id}:hr`, Array.from({ length: TICKS }, (_, i) => 120 + n * 8 + Math.round(12 * Math.sin(i / 9)))],
  [`${id}:zone`, Array.from({ length: TICKS }, (_, i) => (i % 40 > 25 ? 'warm' : 'active'))],
  [`${id}:rings`, Array.from({ length: TICKS }, (_, i) => Math.round(i * (1.1 - n * 0.4)))],
]));
const challenge = at => ({ type: 'challenge', timestamp: at, data: { start: at - 60_000, end: at, result: 'success', zoneId: 'warm', requiredCount: 1 } });
const ride = {
  startTime: START, endTime: RESUMED + 1_945_000, date: '2026-12-31', totalRings: 774,
  participants: Object.fromEntries(pair.map((id, n) => [id, { displayName: `Person ${n ? 'B' : 'A'}`, measuredDurationMs: 2_100_000 }])),
  timeline: { interval_seconds: 5, tick_count: TICKS, series: rideSeries, events: [] },
};
const SENTENCES = ['Racing across open country and stunning landscapes.', 'Desert canyons, jungle trails, coastal highways and volcanic terrain.', 'The ultimate festival of speed waits over the next hill.'];
const details = {
  'group:joined': {
    ...ride, id: 'group:joined', sessionId: 'group:joined', isGroup: true, media: null, durationMs: 2_155_000, elapsedMs: 2_579_000,
    segments: [{ sessionId: 'p1', sourceStartMs: START, offsetMs: 0, durationMs: 210_000, gapBeforeMs: 0 }, { sessionId: 'p2', sourceStartMs: RESUMED, offsetMs: 215_000, durationMs: 1_945_000, gapBeforeMs: 424_000 }],
    seams: [{ atMs: 215_000, gapMs: 424_000 }], activities: [],
    timeline: { ...ride.timeline, events: [challenge(RESUMED + 400_000), challenge(RESUMED + 1_500_000)] },
  },
  described: {
    ...ride, sessionId: 'described', durationMs: 2_155_000,
    summary: { voiceMemos: [], media: [{ primary: true, title: 'Workout', showTitle: 'Example Show', contentId: 'plex:1', grandparentId: '1', description: SENTENCES.join(' ') }] },
  },
};
const gem = (id, color, holder) => ({ contestId: id, label: id, color, status: 'won', holderIds: [holder] });
// Person A has no wallet; person D holds four gems.
const view = {
  mode: 'live', learners: people.slice(1).map((p, i) => ({ learnerId: p.id, name: p.name, available: 44 - i * 9 })), goals: [],
  contests: [gem('one', '#19d47b', 'person-b'), gem('two', '#ffc531', 'person-c'), ...['#2f6bff', '#ff3b5c', '#19d47b', '#ffc531'].map((c, i) => gem(`d${i}`, c, 'person-d'))],
};

const failures = [];
const check = (name, ok, seen) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${JSON.stringify(seen)}`}`); if (!ok) failures.push(name); };
const same = values => Math.max(...values) - Math.min(...values) <= 1;

const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
try {
  // The garage: a 1920x1080 screen shown at 1.4.
  const context = await browser.newContext({ viewport: { width: 1371, height: 771 }, deviceScaleFactor: 1.4, reducedMotion: 'reduce', hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', r => r.request().url().startsWith(origin) ? r.continue() : r.abort());
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(([s, r]) => { window.fixtureSessions = s; window.fixtureRoster = r; }, [{ sessions, total: sessions.length }, people.map(({ id, name }) => ({ id, name }))]);
  await page.goto(origin);
  const shot = async name => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400); // the module's fade-in
    await page.screenshot({ path: join(outDir, `${name}.png`) });
    const { faults } = await page.evaluate(faultsScript({}));
    check(`${name}: the check after a deploy finds nothing broken`, faults.length === 0, faults);
  };

  if (has('cards') || has('list')) {
    await page.evaluate(v => window.renderHome({ view: v }), view);
    await page.waitForSelector('.fitness-momentum__card');
    await shot('home');
  }
  if (has('cards')) {
    const cards = await page.evaluate(() => [...document.querySelectorAll('.fitness-momentum__card')].map(card => {
      const r = el => el.getBoundingClientRect();
      const box = r(card), all = s => [...card.querySelectorAll(s)];
      const labels = all('.fitness-momentum__weeklabel').map(el => { const range = document.createRange(); range.selectNodeContents(el); return r(range); });
      return {
        right: box.right, top: box.top, bottom: box.bottom,
        widest: Math.max(...all('*').map(el => r(el).right)),
        faceOffset: (r(card.querySelector('.fitness-momentum__avatar')).left + r(card.querySelector('.fitness-momentum__avatar')).right - box.left - box.right) / 2,
        barsBottom: r(card.querySelector('.fitness-momentum__weekbar')).bottom,
        labelGap: Math.min(...labels.slice(1).map((l, i) => l.left - labels[i].right)),
        coinTop: card.querySelector('.fitness-momentum__coin') ? r(card.querySelector('.fitness-momentum__coin')).top : null,
        gemTops: all('.fitness-momentum__gems > span').map(el => Math.round(r(el).top)),
      };
    }));
    check('cards: nothing sticks out of a card', cards.every(c => c.widest <= c.right + 0.5), cards.map(c => +(c.widest - c.right).toFixed(1)));
    check('cards: faces are centred', cards.every(c => Math.abs(c.faceOffset) <= 1), cards.map(c => +c.faceOffset.toFixed(1)));
    check('cards: dates keep 6px apart', cards.every(c => c.labelGap >= 6), cards.map(c => +c.labelGap.toFixed(1)));
    check('cards: coins are level', same(cards.map(c => c.coinTop).filter(t => t != null)), cards.map(c => c.coinTop));
    check('cards: gems stay on one row', cards.every(c => new Set(c.gemTops).size <= 1), cards.map(c => c.gemTops));
    check('cards: all the same height, wallet or not', same(cards.map(c => c.bottom)), cards.map(c => Math.round(c.bottom)));
    check('cards: bars share a baseline', same(cards.map(c => c.barsBottom)), cards.map(c => c.barsBottom));
    // A personal screen may not read the family's rewards: its rider gets a coin alone, in a foot of the same height.
    await page.evaluate(id => window.renderHome({ view: null, selectable: [id] }), people[1].id);
    const coinOnly = await page.evaluate(() => ({ bars: document.querySelector('.fitness-momentum__weekbar').getBoundingClientRect().bottom, coins: document.querySelectorAll('.fitness-momentum__coin').length }));
    check('cards: a coin alone keeps the bars where they were', coinOnly.coins === 1 && Math.abs(coinOnly.bars - cards[0].barsBottom) <= 1, { ...coinOnly, was: cards[0].barsBottom });
    await page.evaluate(v => window.renderHome({ view: v }), view);
  }
  if (has('list')) {
    const list = await page.evaluate(() => {
      const card = document.querySelector('.dashboard-card--workouts'), panel = card.closest('.screen-widget'), stack = card.querySelector('.mantine-Stack-root');
      const style = getComputedStyle(card);
      return { background: style.backgroundColor, padding: style.paddingTop, over: Math.round(card.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom), scrolls: stack.scrollHeight > stack.clientHeight + 1, mask: getComputedStyle(stack).maskImage || getComputedStyle(stack).webkitMaskImage };
    });
    check('list: one box, not a box in a panel', list.background === 'rgba(0, 0, 0, 0)' && list.padding === '0px', list);
    check('list: ends inside its panel', list.over <= 0, list.over);
    check('list: scrolls', list.scrolls, list);
    check('list: fades out at the bottom', list.mask?.includes('gradient'), list.mask);

    // A finger that drags the list scrolls it and opens nothing; a tap opens the row.
    const at = await page.locator('.session-row').nth(2).boundingBox();
    const finger = { x: Math.round(at.x + at.width / 2), y: Math.round(at.y + 40) };
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.synthesizeScrollGesture', { ...finger, yDistance: -200, gestureSourceType: 'touch', speed: 800 });
    const dragged = await page.evaluate(() => ({ top: document.querySelector('.dashboard-card--workouts > .mantine-Stack-root').scrollTop, picked: [...window.picked] }));
    check('list: a finger drag scrolls and opens nothing', dragged.top > 100 && dragged.picked.length === 0, dragged);
    await page.touchscreen.tap(finger.x, finger.y);
    const picked = await page.evaluate(() => window.picked);
    check('list: a tap opens one workout', picked.length === 1, picked);

    // The gamepad's row is whole: clear of the fade going down, of the date header going up.
    const covered = () => page.evaluate(() => {
      const row = document.activeElement, stack = document.querySelector('.dashboard-card--workouts > .mantine-Stack-root');
      if (!row?.matches('.session-row')) return { focus: row?.className };
      const r = row.getBoundingClientRect(), box = stack.getBoundingClientRect();
      const header = Math.max(...[...stack.querySelectorAll('.session-date-header')].map(h => h.getBoundingClientRect()).filter(h => h.top <= box.top + 1).map(h => h.bottom));
      return { below: Math.round(r.bottom - (box.bottom - 32)), above: Math.round(Math.max(header, box.top) - r.top) };
    });
    const walk = async (key, n) => { const seen = []; for (let i = 0; i < n; i++) { await page.keyboard.press(key); seen.push(await covered()); } return seen; };
    const clear = seen => seen.every(c => c.below <= 1 && c.above <= 1);
    const down = await walk('ArrowDown', 8), up = await walk('ArrowUp', 8);
    check('list: the gamepad row clears the fade', clear(down), down);
    check('list: the gamepad row clears the date header', clear(up), up);
  }
  if (has('suggestions')) {
    const words = 'Open-world racing across stunning landscapes. Desert canyons, jungle trails, coastal highways and volcanic terrain with more to see on every road.';
    const common = { title: 'Example Workout', description: words, thumbnail: '/x.svg', poster: '/x.svg', durationMinutes: 30 };
    await page.evaluate(list => window.renderSuggestions(list), [{ ...common, type: 'next_up' }, { ...common, type: 'resume', progress: { percent: 59 } },
      { ...common, type: 'memorable', reason: 'Effort 19' }, { ...common, type: 'discovery', reason: 'Last done 322 days ago' }]);
    await shot('suggestions');
    const style = await page.addStyleTag({ content: '.suggestion-card__title-desc { flex: 0 1 auto !important; -webkit-line-clamp: 5 !important }' }), { faults } = await page.evaluate(faultsScript({}));
    check('broken on purpose: the check after a deploy sees a line cut through the middle', faults.some(({ kind }) => kind === 'cut'), faults);
    await style.evaluate(el => el.remove());
  }
  if (has('detail')) {
    await page.evaluate(() => window.renderDetail('group:joined'));
    await page.waitForSelector('.race-chart__gap-label');
    await shot('detail-joined');
    const joined = await page.evaluate(() => {
      const r = el => el.getBoundingClientRect(), label = document.querySelector('.race-chart__gap-label'), box = r(label.querySelector('rect'));
      const overlay = document.querySelector('.session-detail__overlay'), mid = b => (b.left + b.right) / 2;
      return {
        text: label.textContent, width: box.width, textWidth: r(label.querySelector('text')).width,
        off: mid(box) - mid(r(overlay.querySelector('line[stroke-dasharray="3 3"]'))),
        clash: [...document.querySelectorAll('.race-chart__axes text')].map(r).filter(t => t.left < box.right && t.right > box.left && t.top < box.bottom && t.bottom > box.top).length,
        ends: [...overlay.querySelectorAll('g > line')].map(l => +l.getAttribute('x1')), plot: +overlay.getAttribute('width') - 120,
      };
    });
    check('detail: the unrecorded time is named on its line', joined.text === '7m gap' && Math.abs(joined.off) <= 2, joined);
    check('detail: the gap label holds its text and covers no time label', joined.textWidth < joined.width && joined.clash === 0, joined);
    // Ticks 123 and 343 of 431, give or take the 3-tick slide to the visible zone change.
    const ticks = joined.ends.map(x => ((x - 30) / joined.plot) * 431);
    check('detail: challenges after a gap sit where they happened', ticks.length === 2 && Math.abs(ticks[0] - 123) <= 3 && Math.abs(ticks[1] - 343) <= 3, ticks);

    await page.evaluate(() => window.renderDetail('described'));
    await page.waitForSelector('.session-detail__thumb-desc');
    await shot('detail-described');
    const text = await page.evaluate(() => {
      const r = s => document.querySelector(s).getBoundingClientRect(), span = document.querySelector('.session-detail__thumb-desc span');
      return { text: span.textContent, cut: span.scrollHeight > span.clientHeight + 1, clear: r('.session-detail__add-memo').left - r('.session-detail__thumb-desc span').right };
    });
    check('detail: the description ends at a full sentence', !text.cut && SENTENCES.some((_, i) => text.text === SENTENCES.slice(0, i + 1).join(' ')), text);
    check('detail: the description is clear of the buttons', text.clear >= 0, text);
    // The check after a deploy has to notice a page that did break.
    for (const [kind, css] of [
      ['cut', '.session-detail__thumb-desc, .session-detail__thumb-desc * { -webkit-line-clamp: none !important; text-overflow: clip !important; mask: none !important } .session-detail__thumb-desc { height: 9px !important; overflow: hidden !important }'],
      ['overlap', '.session-detail__meta-item:nth-of-type(n+2) { transform: translateX(-70px) }'],
      ['wide', 'html, body { overflow: visible !important } #root { width: 130vw !important }'],
      ['empty', '#root { visibility: hidden }'],
    ]) {
      const style = await page.addStyleTag({ content: css }), { faults } = await page.evaluate(faultsScript({}));
      check(`broken on purpose: the check after a deploy says "${kind}"`, faults.some(fault => fault.kind === kind), faults);
      await style.evaluate(el => el.remove());
    }
  }
  if (has('bank')) {
    await page.evaluate(() => window.renderBank());
    await page.waitForSelector('.bank-door__title');
    await shot('bank');
    const bank = await page.evaluate(() => {
      const r = s => document.querySelector(s).getBoundingClientRect().toJSON();
      return { main: r('.fitness-frame__main'), bank: r('.bank-app'), first: r('.bank-door__coins'), last: r('.bank-door__title') };
    });
    check('bank: fills everything beside the menu', ['left', 'top', 'right', 'bottom'].every(k => Math.abs(bank.main[k] - bank.bank[k]) <= 1), { main: bank.main, bank: bank.bank });
    const above = bank.first.top - bank.bank.top, below = bank.bank.bottom - bank.last.bottom;
    check('bank: the message sits in the middle', Math.abs(above - below) <= 24, { above, below });
  }
  if (has('window')) {
    for (const size of [{ width: 1371, height: 771 }, { width: 1512, height: 900 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(size);
      const box = await page.evaluate(() => { const r = document.querySelector('.fitness-app-viewport').getBoundingClientRect(); return { width: Math.round(r.width), height: Math.round(r.height) }; });
      check(`window: fills ${size.width}x${size.height}`, box.width === size.width && box.height === size.height, box);
    }
    // Scrollbars that take room (browser.launch keeps them).
    await page.setViewportSize({ width: 1371, height: 700 });
    await page.addStyleTag({ content: 'html{overflow-y:scroll;scrollbar-gutter:stable}' });
    const short = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, room: document.documentElement.clientWidth, scrolls: document.documentElement.scrollHeight > document.documentElement.clientHeight }));
    check('window: a short one scrolls down, never sideways', short.scrolls && short.page <= short.room, short);
  }
  check('the app font was used', await page.evaluate(() => [...document.fonts].some(f => f.family.includes('Roboto Condensed') && f.status === 'loaded')), 'not loaded');
  check('no page errors', errors.length === 0, errors);
} finally {
  await browser.close();
  await new Promise(r => server.close(r));
}
console.log(`screenshots: ${outDir}`);
process.exitCode = failures.length ? 1 : 0;
