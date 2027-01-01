import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { compile } from 'sass';
import { resolve } from 'node:path';
import { openHeld } from './loadingProbe.fixture.mjs';

// Run the real panel, stylesheet and school resource hooks without a kiosk or signed-in session.
let html;
test.beforeAll(async () => {
  const school = resolve('__app_modules/learning/school/browser');
  const frontend = resolve('frontend/node_modules');
  const bundle = await build({
    external: ['/fonts/*'], write: false, bundle: true, outdir: 'out', jsx: 'automatic', nodePaths: [frontend],
    alias: { '#frontend': resolve('frontend/src'), react: resolve(frontend, 'react'), 'react-dom': resolve(frontend, 'react-dom') },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    stdin: { resolveDir: school, loader: 'jsx', contents: `
      import { createRoot } from 'react-dom/client';
      import '@mantine/core/styles.css';
      import './School.scss';
      import SessionHistory from './admin/SessionHistory.jsx';
      import StudentPanel from './home/StudentPanel.jsx';
      import ReportPanel from './report/ReportPanel.jsx';
      const View = { SessionHistory, StudentPanel, ReportPanel, FocusedReport: ReportPanel }[location.hash.slice(1)];
      createRoot(document.getElementById('root')).render(<View userId={location.hash === '#FocusedReport' ? 'a' : null} onOpen={() => {}} />);
    ` },
    plugins: [{ name: 'school-fixtures', setup(builder) {
      builder.onLoad({ filter: /\.scss$/ }, ({ path }) => ({ loader: 'css', contents: compile(path, { logger: { warn() {} } }).css }));
      builder.onLoad({ filter: /schoolApi\.js$/ }, () => ({ contents: `
        export const schoolApi = new Proxy({}, { get: (_, method) => async () => {
          const response = await fetch('/api/' + method);
          return { ok: response.ok, data: await response.json() };
        } });
        export const createSchoolApi = () => schoolApi;
      ` }));
      builder.onLoad({ filter: /useSchoolFeatureApi\.js$/ }, () => ({ contents: `
        const api = new Proxy({}, { get: (_, method) => async () => {
          const response = await fetch('/api/' + method);
          if (!response.ok) throw Error('offline');
          return response.json();
        } });
        export const useSchoolAdminApi = () => api;
      ` }));
      builder.onLoad({ filter: /SchoolProfileContext\.jsx$/ }, () => ({ contents: 'export const useSchoolProfile = () => ({ currentUser: { id: "a", name: "Alpha" } });' }));
      builder.onLoad({ filter: /WebSocketService\.js$/ }, () => ({ contents: 'export const wsService = { subscribe() {}, onStatusChange() {} };' }));
      builder.onLoad({ filter: /ProfileAvatar\.jsx$/ }, () => ({ contents: 'export default () => null;' }));
    } }],
  });
  const get = ext => bundle.outputFiles.find(file => file.path.endsWith(ext)).text;
  html = `<!doctype html><style>${get('.css')}</style><div class="school-surface" id="root" style="height:100vh"></div><script>${get('.js')}</script>`;
});

const answers = {
  roster: [{ id: 'a', name: 'Alpha' }], curriculumUnits: { units: [] },
  learnerSessions: { sessions: [{ sessionId: 'one', unitId: 'Practice' }] }, sessionEvents: { events: [] },
  report: { learners: [{ id: 'a', name: 'Alpha', reports: [
    { program: 'quiz', state: 'active', label: 'Practice', metrics: [], next: { label: 'Study' } },
  ] }] },
  periods: [], results: [], wallet: { balance: 3 }, agendaPreview: { sections: [] },
  progress: { summary: { evidenceCount: 1, responseCount: 1, completionCount: 1, scorePercent: 100, pendingCount: 0 }, recentScores: [], followUps: [] },
  progressOptions: {}, flashcardReport: { decks: [{ id: 'cards', title: 'Practice cards' }] },
};
const reportAnchors = [
  '.school-progress__filters', '[aria-label="Academic period"]', '[aria-label="Subject"]',
  '.school-progress__check input', '.school-report__learner-head', '.school-report__program',
];
for (const width of [360, 1440]) {
  for (const [name, method, anchors, result] of [
    ['SessionHistory', 'learnerSessions', ['.school-admin__heading', '.school-admin__body input'], '[data-testid="session-thread"]'],
    ['StudentPanel', 'report', ['.school-rail__identity', '.school-rail__name', '.school-rail__facts'], '.school-rail__next-action'],
    ['ReportPanel', 'flashcardReport', reportAnchors, '.ds-slot--loaded > .school-report__flashcards'],
    ['FocusedReport', 'flashcardReport', reportAnchors, '.ds-slot--loaded > .school-report__flashcards'],
  ]) test(`${name} holds late data at ${width}px`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
    const reads = Array.from({ length: 3 }, () => Promise.withResolvers());
    let count = 0;
    const probe = await openHeld(page, { name, width, url: '/fixture#' + name,
      answer: ({ pathname }) => {
        const key = pathname.split('/').pop();
        return key === method ? reads[count++].promise : answers[key] ?? [];
      },
    });
    const held = page.locator('.ds-slot--loading');
    await expect(held.first()).toBeVisible({ timeout: 3500 });
    await probe.settle();
    await expect(held).toHaveCount(1);
    await expect(held.locator('[aria-hidden="true"] :is(a[href],button:enabled,input:enabled,[tabindex="0"])')).toHaveCount(0);
    const before = await probe.places(anchors);
    let movement = 0;
    async function check() {
      await probe.settle();
      const after = await probe.places(anchors);
      probe.expectStill(before, after);
      for (const key of anchors) for (const side of ['top', 'left']) {
        movement = Math.max(movement, Math.abs(before[key][side] - after[key][side]));
      }
    }
    reads[0].resolve({ status: 503 });
    await expect(page.getByRole('alert')).toBeVisible();
    await check();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(held).toHaveCount(1);
    await check();
    reads[1].resolve(answers[method]);
    await expect(held).toHaveCount(0);
    await expect(page.locator(result)).toBeVisible();
    await check();
    if (name === 'SessionHistory') {
      await page.getByRole('button', { name: 'Refresh' }).click();
      reads[2].resolve({ status: 503 });
      await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
      await expect(page.locator(result)).toBeVisible();
      await check();
    }
    console.log(`${name} ${width}: maximum movement ${movement}px`);
    await probe.expectNoShift();
    expect(errors).toEqual([]);
  });
}
