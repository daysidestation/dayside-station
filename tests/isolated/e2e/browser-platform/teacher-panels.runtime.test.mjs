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
      import './teacher/Teacher.scss';
      import ActiveOverrides from './teacher/panels/ActiveOverrides.jsx';
      createRoot(document.getElementById('root')).render(<div className="teacher-workspace">
        <section className="teacher-fix-section">
          <div className="teacher-fix-section__heading"><h3>School lesson tools</h3><a href="#">Back to sections</a></div>
          <ActiveOverrides />
        </section>
        <section className="teacher-fix-section">
          <div className="teacher-fix-section__heading"><h3 id="fix-calendar-title">School calendar</h3></div>
        </section>
      </div>);
    ` },
    plugins: [{ name: 'teacher-fixtures', setup(builder) {
      builder.onLoad({ filter: /\.scss$/ }, ({ path }) => ({ loader: 'css', contents: compile(path, { logger: { warn() {} } }).css }));
      builder.onLoad({ filter: /schoolApi\.js$/ }, () => ({ contents: `
        export const schoolApi = new Proxy({}, { get: (_, method) => async () => {
          const response = await fetch('/api/' + method);
          return { ok: response.ok, status: response.status, data: await response.json() };
        } });
        export const createSchoolApi = () => schoolApi;
      ` }));
      builder.onLoad({ filter: /TeacherProfileContext\.jsx$/ }, () => ({ contents: 'export const useTeacherProfileOptional = () => null;' }));
      builder.onLoad({ filter: /WebSocketService\.js$/ }, () => ({ contents: 'export const wsService = { subscribe() {}, onStatusChange() {} };' }));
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
