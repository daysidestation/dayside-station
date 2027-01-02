import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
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
    alias: { '@shared-interaction': resolve('shared/interaction'), '#frontend': resolve('frontend/src'), react: resolve(frontend, 'react'), 'react-dom': resolve(frontend, 'react-dom') },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    stdin: { resolveDir: school, loader: 'jsx', contents: `
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import '@mantine/core/styles.css';
      import './School.scss';
      import './teacher/Teacher.scss';
      import ActiveOverrides from './teacher/panels/ActiveOverrides.jsx';
      import { MantineProvider } from '@mantine/core';
      import DaysOffPanel from './teacher/panels/DaysOffPanel.jsx';
      import PeriodsTimeline from './teacher/panels/PeriodsTimeline.jsx';
      import AssignmentsView from './teacher/panels/AssignmentsView.jsx';
      import MilestonesPanel from './teacher/panels/MilestonesPanel.jsx';
      import { MemoryRouter } from 'react-router-dom';
      import LearnerPage from './teacher/LearnerPage.jsx';
      import { CoinsRosterView, CurriculumView, HistoryView } from './teacher/WorkspaceViews.jsx';
      const pair = location.pathname.split('/')[1];
      const learner = { id: 'learner', name: 'Student' };
      function Cards() {
        const [current, setCurrent] = useState(learner);
        window.switchLearner = id => setCurrent({ ...learner, id });
        return <LearnerPage learner={current} route={{ section: 'words' }} kids={[current]} studyDay="2026-05-01" />;
      }
      const views = {
        coins: <CoinsRosterView />,
        reading: <LearnerPage learner={learner} route={{ section: pair }} kids={[learner]} studyDay="2026-05-01" />,
        words: <Cards />,
        timeline: <HistoryView learnerId={learner.id} learnerName={learner.name} />,
        curriculumUnits: <CurriculumView kids={[learner]} />,
      };
      const content = pair === 'calendar' ? <section className="teacher-fix-section">
        <DaysOffPanel /><PeriodsTimeline />
      </section> : pair === 'assignments' ? <div className="teacher-view">
        <AssignmentsView learnerId="learner" /><MilestonesPanel learnerId="learner" />
      </div> : <>
        <section className="teacher-fix-section">
          <div className="teacher-fix-section__heading"><h3>School lesson tools</h3><a href="#">Back to sections</a></div>
          <ActiveOverrides />
        </section>
        <section className="teacher-fix-section">
          <div className="teacher-fix-section__heading"><h3 id="fix-calendar-title">School calendar</h3></div>
        </section>
      </>;
      createRoot(document.getElementById('root')).render(<MantineProvider>
        <MemoryRouter><div className="teacher-workspace">{views[pair] ?? content}</div></MemoryRouter>
      </MantineProvider>);
    ` },
    plugins: [{ name: 'teacher-fixtures', setup(builder) {
      builder.onLoad({ filter: /\.scss$/ }, ({ path }) => ({ loader: 'css', contents: compile(path, { logger: { warn() {} } }).css }));
      builder.onLoad({ filter: /iconRegistry\.js$/ }, ({ path }) => ({
        contents: readFileSync(path, 'utf8').replace(/import\.meta\.glob\(.*\);/, '{};'),
      }));
      builder.onLoad({ filter: /schoolApi\.js$/ }, () => ({ contents: `
        export const schoolApi = new Proxy({}, { get: (_, method) => async () => {
          const response = await fetch('/api/' + method);
          return { ok: response.ok, status: response.status, data: await response.json() };
        } });
        export const createSchoolApi = () => schoolApi;
      ` }));
      builder.onLoad({ filter: /cardLadderAdminApi\.js$/ }, () => ({ contents: `
        import { schoolApi } from '../schoolApi.js';
        export const cardLadderAdminApi = schoolApi, createCardLadderAdminApi = () => schoolApi;
        export default cardLadderAdminApi;
      ` }));
      builder.onLoad({ filter: /teacherWorkspaceApi\.js$/ }, () => ({ contents: `
        import { schoolApi } from '../schoolApi.js';
        export const teacherWorkspaceApi = schoolApi, createTeacherWorkspaceApi = () => schoolApi;
        export default teacherWorkspaceApi;
      ` }));
      builder.onLoad({ filter: /TeacherProfileContext\.jsx$/ }, () => ({ contents: 'const profile = {currentTeacher: {id: "teacher"}, teachers: []}; export const useTeacherProfileOptional = () => profile, useTeacherProfile = () => profile;' }));
      builder.onLoad({ filter: /WebSocketService\.js$/ }, () => ({ contents: 'export const wsService = { subscribe() {return () => {}}, onStatusChange() {return () => {}} };' }));
    } }],
  });
  const get = ext => bundle.outputFiles.find(file => file.path.endsWith(ext)).text;
  html = `<!doctype html><style>${get('.css')}</style><div class="school-surface" data-school-surface="teacher" id="root"></div><script>${get('.js')}</script>`;
});

for (const width of [360, 1440]) {
  test(`ActiveOverrides keeps calendar still through retry, refresh and empty at ${width}px`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
    const reads = Array.from({ length: 4 }, () => Promise.withResolvers());
    let count = 0;
    let bypasses = 0;
    const bypassRefresh = Promise.withResolvers();
    const probe = await openHeld(page, { name: 'ActiveOverrides', width, url: '/fixture',
      answer: ({ pathname }) => {
        if (pathname === '/api/passOverrides') return reads[count++].promise;
        if (pathname === '/api/programDayBypasses') return ++bypasses === 3 ? bypassRefresh.promise : { status: 404 };
        return {};
      },
    });
    const held = page.locator('.ds-slot--loading');
    await expect(held).toBeVisible();
    await probe.settle();
    await expect(held.locator('[aria-hidden="true"] :is(a[href],button:enabled,input:enabled,[tabindex="0"])')).toHaveCount(0);
    const anchors = ['.teacher-fix-section__heading a', '.teacher-panel__title', '#fix-calendar-title'];
    const before = await probe.places(anchors);
    let movement = 0;
    async function check() {
      await probe.settle();
      const after = await probe.places(anchors);
      for (const key of anchors) for (const side of ['top', 'left']) {
        movement = Math.max(movement, Math.abs(before[key][side] - after[key][side]));
      }
      console.log('ActiveOverrides', width, 'maximum movement', movement);
      probe.expectStill(before, after);
    }
    reads[0].resolve({ status: 503 });
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 2500 });
    await check();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(held).toBeVisible();
    await check();
    reads[1].resolve({ overrides: { lesson: 60 } });
    const known = page.getByText('bar 60%');
    await expect(known).toBeVisible();
    await check();
    for (const index of [2, 3]) {
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect.poll(() => count).toBe(index + 1);
      await expect(known).toBeVisible();
      await expect(held).toHaveCount(0);
      if (index === 2) {
        await expect.poll(() => bypasses).toBe(3);
        reads[index].resolve({ overrides: { lesson: 60 } });
        await check();
        await expect(known).toBeVisible();
        await expect(held).toHaveCount(0);
        bypassRefresh.resolve({ status: 503 });
      } else reads[index].resolve({ overrides: {} });
      await check();
      if (index === 2) await expect(known).toBeVisible();
      else await expect(page.getByText(/Nothing is overridden/)).toBeVisible();
    }
    await probe.expectNoShift();
    expect(errors).toEqual([]);
  });
}

for (const width of [360, 1440]) {
  for (const [method, nextTitle, payload, known] of [
    ['calendar', 'Academic periods', { today: '2026-06-01', except: [
      { from: '2026-07-01', to: '2026-07-02', label: 'Summer break' },
    ] }, 'Summer break'],
    ['assignments', 'Milestones', { courses: Array.from({ length: 24 }, (_, i) => 'course-' + i) }, 'Geometry'],
  ]) {
    test(`${method} keeps ${nextTitle} still at ${width}px`, async ({ page }) => {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
      const reads = Array.from({ length: 3 }, () => Promise.withResolvers());
      let count = 0;
      const probe = await openHeld(page, { name: method, width, url: `/${method}/fixture`,
        answer: ({ pathname }) => {
          if (pathname === '/api/' + method) return reads[count++].promise;
          if (pathname === '/api/curriculumUnits') return { units: [{ courseId: 'course-0', courseTitle: 'Geometry', unitId: 'unit' }] };
          if (pathname === '/api/periods') return [];
          return { milestones: [] };
        },
      });
      const panel = page.locator('.teacher-panel').first();
      const held = panel.locator('.ds-slot--loading');
      await expect(held).toBeVisible();
      await probe.settle();
      const next = page.getByRole('heading', { name: nextTitle });
      await expect(next).toBeInViewport();
      await expect(held.locator('[aria-hidden="true"] :is(a[href],button:enabled,input:enabled,[tabindex="0"])')).toHaveCount(0);
      const anchors = ['.teacher-panel__title', '.teacher-panel + .teacher-panel .teacher-panel__title'];
      const before = await probe.places(anchors);
      async function check() {
        await probe.settle();
        probe.expectStill(before, await probe.places(anchors));
      }
      reads[0].resolve({ status: 503 });
      await expect(panel.getByRole('alert')).toBeVisible();
      await check();
      await panel.getByRole('button', { name: 'Retry' }).click();
      await expect(held).toBeVisible();
      await check();
      reads[1].resolve(payload);
      await expect(panel.getByText(known)).toBeVisible();
      await check();
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect.poll(() => count).toBe(3);
      await expect(held).toHaveCount(0);
      reads[2].resolve({ status: 503 });
      await check();
      await expect(panel.getByText(known)).toBeVisible();
      await expect(held).toHaveCount(0);
      await probe.expectNoShift();
      if (method === 'calendar') {
        await expect(panel.locator('.teacher-panel__answer')).not.toHaveAttribute('tabindex', '0');
      } else {
        const list = panel.getByRole('region', { name: 'Assignments' });
        await expect(list).toHaveAttribute('tabindex', '0');
        await page.keyboard.press('Tab');
        await expect(list).toBeFocused();
        await page.keyboard.press('End');
        await expect(panel.getByRole('link').last()).toBeInViewport();
        await expect(next).toBeInViewport();
        await check();
        const sizer = panel.locator('.teacher-panel__space > .ds-slot__held');
        await expect(sizer).toHaveCSS('display', 'flex');
        await page.emulateMedia({ media: 'print' });
        await expect(sizer).toHaveCSS('display', 'none');
        const answer = panel.locator('.teacher-panel__answer');
        await expect(answer).toHaveCSS('overflow', 'visible');
        await expect(answer.getByRole('link')).toHaveCount(payload.courses.length);
        expect(await answer.evaluate(node => {
          const last = [...node.querySelectorAll('a')].at(-1).getBoundingClientRect();
          return last.height > 0 && last.bottom <= node.getBoundingClientRect().bottom
            && node.scrollHeight <= node.clientHeight;
        })).toBe(true);
      }
      expect(errors).toEqual([]);
    });
  }
}

for (const width of [360, 1440]) {
  for (const [view, endpoint, target, adjacent, payload, known] of [
    ['reading', 'readingShelf', '[data-fold="reading"] .teacher-panel', '[data-fold="words"] button',
      { items: [{ itemId: 'book', title: 'Field notes', progressMode: 'page', projection: { status: 'reading', page: 4 } }] }, 'Field notes'],
    ['words', 'assignments', '[data-fold="words"] .teacher-panel', '[data-fold="sentences"] button',
      { programs: [{ programId: 'flashcards', deckId: 'first' }, { programId: 'flashcards', deckId: 'second' }] }, 'Student is not enrolled in a card-ladder deck.'],
    ['timeline', 'timeline', '.teacher-view > .teacher-panel', '.teacher-panel + .teacher-panel .teacher-panel__title',
      { items: [{ sessionId: 'session', lessonTitle: 'Triangles', studyDay: '2026-05-01' }] }, 'Triangles'],
    ['curriculumUnits', 'curriculumUnits', '#manage-courses .teacher-panel', '#manage-enrollment-heading',
      { units: Array.from({ length: 12 }, (_, i) => ({
        unitId: 'unit-' + i, courseId: 'course-' + i, courseTitle: i ? 'Course ' + i : 'Geometry',
      })) }, 'Geometry'],
  ]) {
    test(`${view} holds its neighboring section through failure and success at ${width}px`, async ({ page }) => {
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
      // Curriculum and syllabi can request the same catalog concurrently.
      let gate = Promise.withResolvers();
      const probe = await openHeld(page, { name: view, width, url: `/${view}/fixture`,
        answer: ({ pathname }) => {
          if (pathname === '/api/' + endpoint) return gate.promise;
          if (pathname.endsWith('/poster.jpg')) return { status: 404 };
          if (pathname === '/api/flashcardTeacherReport') return { decks: [{
            id: 'past', title: 'Reviewed cards', sessions: [{ sessionId: 'practice', reviews: [] }],
          }] };
          if (pathname === '/api/teacherDay') return { learners: [] };
          if (pathname === '/api/agendaPreview') return { sections: [] };
          if (pathname === '/api/reviewLearner') return [];
          return {};
        },
      });
      const panel = page.locator(target).first();
      await expect(panel.locator('.ds-slot--loading')).toBeVisible();
      await probe.settle();
      await expect(page.locator(adjacent).first()).toBeInViewport();
      const anchors = [target, adjacent];
      const before = await probe.places(anchors);
      await page.evaluate(() => { window.shifts.length = 0; });
      gate.resolve({ status: 503 });
      await expect(panel.getByRole('alert')).toBeVisible();
      await probe.settle();
      probe.expectStill(before, await probe.places(anchors));
      gate = Promise.withResolvers();
      await panel.getByRole('button', { name: 'Retry' }).click();
      await expect(panel.locator('.ds-slot--loading')).toBeVisible();
      await probe.settle();
      gate.resolve(payload);
      if (view === 'words') await expect(page.getByText('Reviewed cards')).toBeVisible();
      await expect(panel.getByText(known, { exact: true }).filter({ visible: true }).first()).toBeVisible();
      await probe.settle();
      probe.expectStill(before, await probe.places(anchors));
      await probe.expectNoShift();
      expect(errors).toEqual([]);
    });
  }
}

for (const width of [360, 1440]) {
  test(`weekly roster scrolls locally only when needed at ${width}px`, async ({ page }) => {
    await page.route('**/fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
    const probe = await openHeld(page, { name: 'coins', width, url: '/coins/fixture',
      answer: ({ pathname }) => pathname === '/api/earningsRoster' ? {
        windows: { school: { from: '2026-06-01', to: '2026-06-07' } },
        learners: [{ learnerId: 'learner', learnerName: 'Student', totals: { silver: 1, gems: 0 } }],
      } : {},
    });
    const table = page.getByRole('table', { name: "Everyone's week" });
    await expect(table).toBeVisible();
    await probe.settle();
    const scroll = page.locator('.teacher-coins__scroll');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (width === 360) {
      await expect(scroll).toHaveAttribute('tabindex', '0');
      await scroll.focus();
      await page.keyboard.press('ArrowRight');
      await expect.poll(() => scroll.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
    } else {
      await expect(scroll).not.toHaveAttribute('tabindex', '0');
    }
  });
}

for (const width of [360, 1440]) {
  test(`two ladder decks keep the next fold still on learner replacement at ${width}px`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
    const decks = learner => ({ programs: ['left', 'right'].map(deckId => ({
      deckId, programId: 'flashcards', policy: { mode: 'card-ladder' }, title: learner + ' ' + deckId,
    })) });
    const replacement = Promise.withResolvers();
    let initial = true;
    const probe = await openHeld(page, { name: 'two-decks', width, url: '/words/fixture',
      answer: ({ pathname }) => {
        if (pathname === '/api/assignments') return initial ? decks('First') : replacement.promise;
        if (pathname === '/api/teacherDay') return { learners: [] };
        if (pathname === '/api/agendaPreview') return { sections: [] };
        if (pathname === '/api/flashcardTeacherReport') return { decks: [] };
        if (pathname === '/api/days') return { days: [] };
        if (pathname === '/api/words') return { words: [] };
        return {};
      },
    });
    const managers = page.locator('details.teacher-manage-words');
    await expect(managers).toHaveCount(2);
    await managers.last().locator('summary').click();
    await expect(managers.last()).toHaveAttribute('open', '');
    await probe.settle();
    const sent = '[data-fold="sentences"] button';
    const anchors = ['[data-fold="words"] .teacher-card-records', sent];
    const next = page.locator(sent);
    await next.evaluate(node => node.scrollIntoView({ block: 'center' }));
    await probe.settle();
    await expect(next).toBeInViewport();
    const before = await probe.places(anchors);
    const scroll = await page.evaluate(() => { window.shifts.length = 0; return window.scrollY; });
    const check = async () => {
      await probe.settle();
      const after = await probe.places(anchors);
      const y = await page.evaluate(() => window.scrollY);
      expect(Math.abs(after[sent].top + y - before[sent].top - scroll)).toBeLessThanOrEqual(8);
      probe.expectStill(before, after);
      await expect(next).toBeInViewport();
    };
    initial = false;
    await page.evaluate(() => window.switchLearner('other'));
    await expect(page.getByRole('status', { name: 'Loading Card-ladder decks' })).toBeVisible();
    await expect(page.getByText(/First (left|right)/)).toHaveCount(0);
    await check();
    replacement.resolve(decks('Second'));
    await expect(managers.last()).toHaveAttribute('open', '');
    await expect(managers.last().getByRole('heading', { name: 'Second right' })).toBeVisible();
    await check();
    await probe.expectNoShift();
    const list = page.getByRole('region', { name: 'Card-ladder decks' });
    await expect(list).toHaveAttribute('tabindex', '0');
    await list.focus();
    await page.keyboard.press('End');
    await expect.poll(() => list.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await expect(managers.last().locator('summary')).toBeInViewport();
    expect(errors).toEqual([]);
  });
}
