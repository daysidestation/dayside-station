import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { compile } from 'sass';
import { resolve } from 'node:path';
import { openHeld } from './loadingProbe.fixture.mjs';

// The household, reader, API and surrounding reward collection are all local fixtures.
let html;
test.beforeAll(async () => {
  const owner = resolve('__app_modules/money/economy/browser');
  const frontend = resolve('frontend/src');
  const bundle = await build({
    write: false, bundle: true, outdir: 'out', jsx: 'automatic', nodePaths: [resolve('frontend/node_modules')],
    alias: { '#frontend': frontend, '@': frontend, '@shared-contracts': resolve('shared/contracts') },
    define: { 'import.meta.env': '{}' }, loader: { '.woff2': 'dataurl', '.svg': 'dataurl' },
    stdin: { resolveDir: owner, loader: 'jsx', contents: `
      import { createRoot } from 'react-dom/client';
      import '@mantine/core/styles.css';
      import { MantineProvider } from '@mantine/core';
      import { MemoryRouter, Routes, Route } from 'react-router-dom';
      import Kids from './admin/pages/EconomyKids.jsx';
      import Parent from './bank/screens/AdminPanel.jsx';
      import { BankIdentityProvider } from './bank/identityContext.js';
      import Bank from './bank/StandaloneBank.jsx';
      import { ArcadeRewards } from './market/ArcadeRewards.jsx';
      window.events = [];
      const name = location.pathname.split('/').pop();
      const identity = { registerIdentify: async () => ({ matched: true, userId: 'parent' }) };
      const page = name === 'game' ? <ArcadeRewards learnerId="one" />
        : name === 'parent' ? <BankIdentityProvider value={identity}>
          <Parent nameOf={id => id} onClose={() => {}} /></BankIdentityProvider>
        : name === 'kids' || name === 'child' ? <MantineProvider>
          <MemoryRouter initialEntries={[name === 'kids' ? '/' : '/one']}>
            <Routes><Route path="/:id?" element={<Kids />} /></Routes>
          </MemoryRouter></MantineProvider>
        : <Bank person="one" />;
      createRoot(document.querySelector('#root')).render(page);
    ` },
    plugins: [{ name: 'bank-fixtures', setup(builder) {
      const mock = (filter, contents) => builder.onLoad({ filter }, () => ({ contents, loader: 'jsx', resolveDir: owner }));
      builder.onLoad({ filter: /\.scss$/ }, ({ path }) => ({
        loader: 'css', contents: compile(path, { logger: { warn() {} }, loadPaths: [frontend] }).css,
      }));
      mock(/\/Logger\.js$/, `const log = { child: () => log, debug(){}, warn(){}, error(){},
        info(event, data) { if (event === 'ui.loading.complete') events.push(data); } };
        export default () => log;`);
      mock(/coinCeremonyAudio\.js$/, 'export const playCoinCue = () => {};');
      mock(/\/api\.mjs$/, 'export const DaysideMediaPath = () => "";');
      mock(/useRewards\.js$/, `export const useRewards = ({ learnerId }) => ({
        view: { learnerId, actions: ['earnings.history'], wallet: { available: 20 } },
      });`);
      mock(/RewardCollection\.jsx$/, 'export const RewardCollection = () => <div id="collection">Collection</div>;');
      mock(/useMarketIntent\.js$/, `const start = async () => ({ state: 'done', intent: { id: 'proof' } });
        export const useMarketIntent = () => ({ start, phase: 'idle' });`);
      mock(/economyAdminApi\.js$/, `import { read } from './market/marketApi.js';
        export const economyAdminApi = { overview: () => read('kids'), kid: () => read('child') };`);
      mock(/marketApi\.js$/, `
        export const read = async path => {
          const response = await fetch('/api/' + path);
          return { ok: response.ok, status: response.status, value: await response.json() };
        };
        export const waitForIntent = () => {};
        export const marketApi = {
          parent: { overview: () => read('parent'), switches: () => read('switches') },
          people: async () => ({ ok: true, value: [{ id: 'one' }, { id: 'two' }] }),
          bank: () => read('account'), previewTransfer: () => read('give'),
          previewDeposit: () => read('save'), arcadeQuote: () => read('game'),
        };`);
    } }],
  });
  const get = ext => bundle.outputFiles.find(file => file.path.endsWith(ext)).text;
  html = `<!doctype html><style>body{margin:0}${get('.css')}</style><div id="root" style="height:100vh"></div><script>${get('.js')}</script>`;
});

const account = { person: 'one', mode: 'live', balances: { silver: 50 }, features: { transfers: true, savings: true },
  depositOffers: [{ currency: 'silver', id: 'week', term: '1w' }] };
const cases = {
  kids: ['KidsList', { kids: [account], roster: [account] }, 'table[aria-label=Kids]'],
  child: ['KidDetail', { ...account, exact: { silver: 50 } }, 'table[aria-label=Balances]'],
  parent: ['AdminPanel', { kids: [account], mode: 'live' }, '[data-testid=parent-panel]'],
  account: ['BankApp', account, '.bank-home:not([aria-hidden])'],
  give: ['Give', { outcome: 'allow', message: 'Gift allowed' }, '.bank-primary:enabled'],
  save: ['Save', { interestAtMaturity: 3, maturesAt: '2030-01-08' }, '.bank-primary:enabled'],
  game: ['GameTime', { outcome: 'allow', units: 5, amount: 3 }, '[data-arcade-action]'],
};
for (const width of [360, 1440]) for (const [name, [owner, value, loaded]] of Object.entries(cases)) {
  test(`${owner} holds through failure and retry at ${width}`, async ({ page }) => {
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    const replies = [Promise.withResolvers(), Promise.withResolvers()];
    let calls = 0;
    const probe = await openHeld(page, { name, width, url: '/fixture/' + name,
      answer: ({ pathname }) => pathname === '/api/' + name ? replies[calls++].promise : account });
    const split = name === 'give' || name === 'save';
    if (split) await page.locator('[data-verb=' + name + ']').evaluate(node => node.click());
    await expect.poll(() => calls).toBe(1);
    const held = page.locator('.ds-slot--loading');
    await expect(held).toBeVisible();
    await probe.settle();
    await expect(held.locator('[aria-hidden=true] :is(button,input,a[href],[tabindex="0"])')).toHaveCount(0);
    const anchors = name === 'kids' ? ['.economy-admin-kids h2']
      : name === 'child' ? ['.economy-admin-kid > a']
      : name === 'game' ? ['#collection'] : ['.bank-head h1', '.bank-head button:last-child', '.bank-body'];
    if (split) anchors.push('.bank-stage', '.bank-split__controls button');
    const before = await probe.places(anchors);
    await page.evaluate(() => { window.shifts = []; });
    async function check() {
      await probe.settle();
      const after = await probe.places(anchors);
      probe.expectStill(before, after);
      console.log(name, width, 'movement', Math.max(...anchors.flatMap(key =>
        ['top', 'left'].map(side => Math.abs(before[key][side] - after[key][side])))));
    }
    replies[0].resolve({ status: 503 });
    await expect(page.getByRole('alert')).toBeVisible();
    await check();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect.poll(() => calls).toBe(2);
    await check();
    replies[1].resolve(name === 'game' ? { ...value, expiresAt: new Date(Date.now() + 60000).toISOString() } : value);
    await expect(page.locator(loaded)).toBeVisible();
    await check();
    expect(await page.evaluate(id => events.filter(e => e.componentId === id).map(e => e.outcome), owner))
      .toEqual(['failed', 'loaded']);
    await probe.expectNoShift();
  });
}

for (const width of [360, 1440]) {
  test(`Parent action denial removes the panel at ${width}`, async ({ page }) => {
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    const probe = await openHeld(page, { name: 'parent-denial', width, url: '/fixture/parent',
      answer: ({ pathname }) => pathname === '/api/switches' ? { status: 403 } : cases.parent[1] });
    const action = page.getByRole('switch');
    await expect(action).toBeVisible();
    const anchors = ['.bank-head h1', '.bank-head button:last-child', '.bank-body'];
    const before = await probe.places(anchors);
    await action.click();
    await expect(page.getByTestId('parent-refused')).toBeVisible();
    await probe.settle();
    await expect(page.getByTestId('parent-panel')).toHaveCount(0);
    probe.expectStill(before, await probe.places(anchors));
  });

  test(`Save keeps its layout when the learned minimum exceeds the balance at ${width}`, async ({ page }) => {
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    const preview = Promise.withResolvers();
    const bank = { ...account, balances: { silver: 10 }, depositOffers: [{ ...account.depositOffers[0], min: 1 }] };
    const probe = await openHeld(page, { name: 'save-empty', width, url: '/fixture/save',
      answer: ({ pathname }) => pathname === '/api/save' ? preview.promise : bank });
    await page.locator('[data-verb=save]').evaluate(node => node.click());
    await expect(page.locator('.bank-save-preview.ds-slot--loading')).toBeVisible();
    await probe.settle();
    const anchors = ['.bank-stage', '.bank-split__controls button', '.bank-save-preview', '.bank-save-space'];
    const before = await probe.places(anchors);
    const stage = page.locator('.bank-stage');
    const size = await stage.boundingBox();
    await page.evaluate(() => { window.shifts = []; });
    preview.resolve({ interestAtMaturity: 0.05 });
    await expect(page.getByText(/Save at least 20/)).toBeVisible();
    await probe.settle();
    const after = await probe.places(anchors);
    console.log('save-empty', width, 'before', before, 'after', after);
    probe.expectStill(before, after);
    expect(Math.abs(size.height - (await stage.boundingBox()).height)).toBeLessThanOrEqual(8);
    await expect(page.locator('.bank-save-preview.ds-slot--empty')).toBeVisible();
    await expect(page.locator('.bank-primary')).toHaveCount(0);
    await probe.expectNoShift();
  });
}
