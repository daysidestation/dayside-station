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
        export const schoolApi = new Proxy({}, { get: (_, method) => method === 'request' ? undefined : async id => {
          const response = await fetch('/api/' + method + (method === 'flashcardReport' ? '/' + id : ''));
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
        const key = pathname.split('/')[2];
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

const feedbackAnchors = ['.school-rail__identity', '.school-rail__today-title', '.school-rail__standing-title'];
const progressWithHistory = {
  ...answers.progress,
  followUps: [{ actionId: 'a1', learnerId: 'a', label: 'Review practice', availability: 'ready' }],
  recentScores: [{ learnerId: 'a', assessmentId: 'a2', activityId: 'quiz', score: { correct: 1, total: 1, percent: 100 } }],
  curriculumHistory: { roots: [{
    key: 'math', kind: 'subject', id: 'math', directEvidenceCount: 1, evidenceState: 'recorded',
    summary: answers.progress.summary, path: { subjectId: 'math' }, children: [],
  }] },
};

for (const width of [360, 1440]) {
  for (const [scenario, view, heldKeys, anchors] of [
    ['empty activity', 'StudentPanel', ['report'], ['.school-rail__identity', '.school-rail__facts', '.school-rail__facts .ds-slot--loaded']],
    ['empty first deck', 'ReportPanel', ['flashcardReport/a'], [...reportAnchors, '.school-report__learner:nth-child(2) .school-report__learner-head']],
    ['late progress', 'FocusedReport', ['progress'], reportAnchors],
    ['empty feedback', 'StudentPanel', ['reviewLearner'], feedbackAnchors],
    ['populated feedback', 'StudentPanel', ['reviewLearner'], feedbackAnchors],
    ['empty agenda after standing', 'StudentPanel', ['agendaPreview'], ['.school-rail__standing-title', '.school-rail__feedback-title']],
    ['agenda after standing', 'StudentPanel', ['agendaPreview'], ['.school-rail__standing-title', '.school-rail__feedback-title']],
    ['late agenda and standing', 'StudentPanel', ['agendaPreview', 'reportCard'], ['.school-rail__identity', '.school-rail__facts', '.school-rail__feedback-title']],
  ]) test(`${scenario} preserves known siblings at ${width}px`, async ({ page }) => {
    await page.route('**/fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
    const pending = new Map(heldKeys.map(key => [key, Promise.withResolvers()]));
    const responses = {
      ...answers, progress: progressWithHistory,
      report: scenario === 'empty activity' ? { learners: [] } : scenario === 'empty first deck'
        ? { learners: [...answers.report.learners, { id: 'b', name: 'Beta', reports: [] }] } : answers.report,
      'flashcardReport/a': { decks: [] }, 'flashcardReport/b': answers.flashcardReport,
      periods: [{ periodId: 'term', startsAt: '2000', endsAt: '2100' }],
      reportCard: { courses: ['Science', 'Art', 'Reading'].map(courseId => ({ courseId, coursePercent: 91 })) },
      agendaPreview: { sections: scenario === 'empty agenda after standing' ? [] : [{ subject: 'Science', servedToday: true }] },
      reviewLearner: scenario === 'empty feedback' ? [] : [
        { itemId: 'note', kind: 'note', note: 'Known feedback' },
        ...(scenario === 'populated feedback' ? [{ itemId: 'note2', kind: 'note', note: 'Another note' }] : []),
      ],
    };
    const probe = await openHeld(page, { name: scenario, width, url: '/fixture#' + view,
      answer: ({ pathname }) => {
        const key = pathname.slice('/api/'.length);
        return pending.get(key)?.promise ?? responses[key] ?? [];
      },
    });
    await expect(page.locator('.ds-slot--loading')).toHaveCount(heldKeys.length);
    await probe.settle();
    if (view === 'StudentPanel') await expect(page.getByText('Coins: 3')).toBeVisible();
    if (scenario === 'late agenda and standing') await expect(page.getByText('Known feedback')).toBeVisible();
    if (pending.has('reviewLearner') || scenario.endsWith('agenda after standing')) {
      await expect(page.getByText('Where you stand')).toBeInViewport();
      if (pending.has('reviewLearner')) await expect(page.getByText('Today', { exact: true })).toBeInViewport();
    }
    if (scenario === 'empty first deck') {
      const sibling = page.getByRole('button', { name: 'Beta' });
      await sibling.scrollIntoViewIfNeeded();
      await expect(sibling).toBeInViewport();
    }
    const before = await probe.places(anchors);
    let remaining = heldKeys.length;
    for (const [key, deferred] of pending) {
      deferred.resolve(responses[key]);
      await expect(page.locator('.ds-slot--loading')).toHaveCount(--remaining);
      await probe.settle();
      const after = await probe.places(anchors);
      const movement = Math.max(...anchors.flatMap(anchor => ['top', 'left'].map(side =>
        Math.abs(before[anchor][side] - after[anchor][side]))));
      console.log(`${scenario} ${width} ${key}: maximum movement ${movement}px`);
      probe.expectStill(before, after);
    }
    if (scenario === 'empty feedback') await expect(page.getByRole('heading', { name: 'Feedback' })).toHaveCount(0);
    if (scenario === 'populated feedback') await expect(page.getByText('Another note')).toBeVisible();
    if (scenario === 'empty agenda after standing') await expect(page.getByRole('heading', { name: 'Today' })).toHaveCount(0);
    if (scenario === 'agenda after standing') await expect(page.getByText('Today', { exact: true })).toBeVisible();
    if (scenario === 'late progress') {
      await expect(page.getByText('Review practice')).toBeVisible();
      await expect(page.getByText('Learning history')).toBeVisible();
      await expect(page.getByText('Recent scores')).toBeVisible();
    }
    if (scenario === 'late agenda and standing') {
      await expect(page.getByText('Where you stand')).toBeVisible();
      await expect(page.getByText('Today', { exact: true })).toBeVisible();
    }
    await probe.expectNoShift();
  });
}
