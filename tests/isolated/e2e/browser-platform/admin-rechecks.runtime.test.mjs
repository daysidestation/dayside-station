import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { compile } from 'sass';
import { openHeld } from './loadingProbe.fixture.mjs';

// These readers have no poll button. Mount them with their real resource registry
// and styles so a test can start a recheck without modifying the production app.
let html;
test.beforeAll(async () => {
  const frontend = resolve('frontend/src');
  const bundle = await build({
    write: false, bundle: true, outdir: 'out', jsx: 'automatic', nodePaths: [resolve('frontend/node_modules')],
    alias: { '#frontend': frontend }, external: ['/fonts/*'],
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import { createRoot } from 'react-dom/client';
      import { MemoryRouter } from 'react-router-dom';
      import { MantineProvider } from '@mantine/core';
      import '@mantine/core/styles.css';
      import '#frontend/Apps/station/station.scss';
      import { HouseholdSummary, StationSetup } from '#frontend/Apps/station/HouseholdSummary.jsx';
      import HealthCoachConfigTab from './__app_modules/wellness/health/browser/admin/agents/HealthCoachConfigTab.jsx';
      import { pollApiResources } from '#frontend/lib/hooks/useApiResource.js';

      window.completed = [];
      window.poll = suffix => pollApiResources(path => path.endsWith('/' + suffix));
      const directory = <a className="station-launch" href="#app">Fixture app</a>;
      const name = location.pathname.split('/').pop();
      const view = name === 'StationSetup' ? <section className="station-local">
        <div className="station-heading">
          <span>Opens on this device</span><StationSetup /><span className="station-household-name">Fixture</span>
        </div>
        {directory}
      </section> : <HouseholdSummary adminScope="one" householdName="Fixture">{directory}</HouseholdSummary>;
      createRoot(document.querySelector('#root')).render(<MantineProvider><MemoryRouter>
        {name === 'goals' || name === 'program-state' ? <HealthCoachConfigTab userId="fixture" /> :
          <div className="station-directory">{view}</div>}
      </MemoryRouter></MantineProvider>);
    ` },
    plugins: [{ name: 'admin-rechecks', setup(builder) {
      builder.onLoad({ filter: /\.scss$/ }, ({ path }) => ({
        loader: 'css', contents: compile(path, { loadPaths: [frontend] }).css,
      }));
      builder.onLoad({ filter: /\/lib\/api\.mjs$/ }, () => ({ contents: `
        export async function DaysideAPI(path) {
          const response = await fetch('/' + path.replace(/^\\//, ''));
          const body = await response.json();
          if (!response.ok) throw Object.assign(new Error('Read failed'), { status: response.status, body });
          return body;
        }
      ` }));
      builder.onLoad({ filter: /\/PublicAuthContext\.jsx$/ }, () => ({ contents: 'export const PublicAuthContext = null;' }));
      builder.onLoad({ filter: /\/createAppLogger\.js$/ }, () => ({ contents: `
        export const createAppLogger = () => ({ debug(){}, warn(){}, info(event, data) {
          if (event === 'ui.loading.complete') window.completed.push(data);
        } });
      ` }));
    } }],
  });
  const source = ext => bundle.outputFiles.find(file => file.path.endsWith(ext)).text;
  html = `<!doctype html><style>${source('.css')}</style><div id="root"></div><script>${source('.js')}</script>`;
});

for (const width of [360, 1440]) for (const name of ['StationSetup', 'HouseholdSummary', 'goals', 'program-state']) {
  test(`${name} keeps confirmed content through poll failure and retry at ${width}`, async ({ page }) => {
    const isDocument = name === 'goals' || name === 'program-state';
    const key = isDocument ? name : 'setup';
    const success = {
      goals: { parsed: { nutrition: { daily_calories: 1800 } } },
      'program-state': { parsed: { program: { id: 'original' } } },
      setup: { apps: [], onboarding: { step: 'services' } },
      household: { members: [] }, integrations: { integrations: [] }, context: { units: { mass: 'lb' } },
    };
    const refresh = Promise.withResolvers(), retry = Promise.withResolvers();
    let reads = 0;
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    const probe = await openHeld(page, { name, width, url: '/fixture/' + name, answer: ({ pathname }) => {
      const asked = pathname.split('/').at(-1);
      if (asked === key) {
        reads++;
        if (reads === 2) return refresh.promise;
        if (reads === 3) return retry.promise;
        if (name === 'goals') return Response.json({ code: 'NOT_FOUND' }, { status: 404 });
      }
      return success[asked];
    } });
    const calories = page.getByLabel('Daily calorie target');
    const id = page.getByLabel('Program ID');
    const link = page.getByRole('link', { name: 'Continue setup' });
    if (isDocument) {
      await page.getByLabel('Weight target (lbs)').waitFor();
      await calories.fill('2100');
      await id.fill('unsaved');
      await page.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
    } else {
      await link.waitFor();
      if (width === 360 && name === 'HouseholdSummary') await page.getByRole('button', { name: 'Fixture' }).click();
    }
    const controls = isDocument ? calories.or(id).or(page.getByRole('button', { name: /^(Save Goals|Clear Program)$/ }))
      : link.or(page.locator('a.station-launch, .station-household-name, .station-members, .station-integrations'));
    await expect(controls).toHaveCount(isDocument || name === 'HouseholdSummary' ? 4 : 3);
    await probe.settle();
    const nodes = await controls.elementHandles();
    const places = () => Promise.all(nodes.map(node => node.boundingBox()));
    const before = await places();
    await page.evaluate(() => { window.shifts = []; });
    async function check() {
      await probe.settle();
      if (isDocument) {
        await expect(calories).toHaveValue('2100');
        await expect(id).toHaveValue('unsaved');
      } else await expect(link).toBeVisible();
      await expect(page.locator('.ds-slot--loading')).toHaveCount(0);
      const after = await places();
      const movement = Math.max(...after.flatMap((box, i) =>
        ['x', 'y'].map(axis => Math.abs(box[axis] - before[i][axis]))));
      console.log(name, width, 'movement', movement);
      expect(movement).toBeLessThanOrEqual(8);
    }
    await page.evaluate(key => window.poll(key), key);
    await expect.poll(() => reads).toBe(2);
    await check();
    refresh.resolve(name === 'program-state' ? { parsed: null } : { status: 500 });
    const warning = page.locator('.ds-slot__stale');
    await expect(warning).toBeVisible();
    await check();
    await warning.getByRole('button', { name: /Retry/ }).evaluate(el => el.click());
    await expect.poll(() => reads).toBe(3);
    await check();
    retry.resolve(success[key]);
    await expect.poll(() => page.evaluate(() => window.completed.filter(c => c.waitType === 'refresh')
      .map(c => c.outcome))).toEqual(['failed', 'loaded']);
    await expect(warning).toHaveCount(0);
    await check();
    await probe.expectNoShift();
  });
}
