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
      import { useCallback, useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import '@mantine/core/styles.css';
      import { MantineProvider } from '@mantine/core';
      import { MemoryRouter, Routes, Route } from 'react-router-dom';
      import Kids from './admin/pages/EconomyKids.jsx';
      import Parent from './bank/screens/AdminPanel.jsx';
      import { BankIdentityProvider } from './bank/identityContext.js';
      import Bank from './bank/StandaloneBank.jsx';
      import AppContainer from '@/modules/AppContainer/AppContainer.jsx';
      import FitnessBank from '../../../wellness/fitness/browser/widgets/Bank/index.jsx';
      import { ArcadeRewards } from './market/ArcadeRewards.jsx';
      window.events = [];
      const name = location.pathname.split('/').pop();
      const identity = { registerIdentify: async () => ({ matched: true, userId: 'parent' }) };
      window.scans = [];
      window.reader = { registerIdentify: () => new Promise(resolve => scans.push(resolve)) };
      function SupervisedBank() {
        const [unlockState, setState] = useState('idle');
        const registerIdentify = useCallback(() => {
          setState('preparing');
          fetch('/api/setup').then(r => setState(r.ok ? 'scanning' : 'denied'));
          return new Promise(resolve => scans.push(resolve));
        }, []);
        window.reader = { registerIdentify, unlockState };
        return <FitnessBank config={{ people: ['one'] }} />;
      }
      const page = name === 'supervised' ? <SupervisedBank />
        : name === 'reader' ? <FitnessBank config={{ people: ['one'] }} />
        : name === 'roster' ? <AppContainer standalone open="bank" />
        : name === 'game' ? <ArcadeRewards learnerId="one" />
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
      mock(/\/appRegistry\.js$/, `import { BankShape } from './launch-shapes.mjs';
        const entry = { label: 'Bank', param: { name: 'person' }, placeholder: BankShape,
          component: async () => { await fetch('/api/code'); return import('./bank/StandaloneBank.jsx'); } };
        export const getApp = () => entry;`);
      mock(/\/economy\/browser\/public\.mjs$/, `export { default as Bank, manifest as bankManifest } from './bank/index.jsx';
        export { BankIdentityProvider } from './bank/identityContext.js';`);
      mock(/\/useIdentity\.js$/, 'export const useOptionalIdentity = () => window.reader;');
      mock(/\/screen-host\/browser\/input\.mjs$/, 'export const getActionBus = () => ({});');
      mock(/\/screen-host\/browser\/runtime\.mjs$/, 'export const Presentation = p => p.children, bindInput = () => {}, offerBack = () => false;');
      mock(/\/screen-host\/browser\/publishers\.mjs$/, 'export const RouteActivity = () => null;');
      mock(/\/RoomContext\.js$/, 'export const useRoomApp = () => true;');
      mock(/\/FeatureOff\.jsx$/, 'export const useFeatureOff = () => false, FeatureOff = () => null;');
      mock(/\/supervision\/browser\/index\.js$/, 'export const SupervisedActivity = p => p.children, useActivityScope = () => null;');
      mock(/\/ItemExperience\.js$/, 'export const itemExperienceProps = () => ({});');
      mock(/\/logging\/singleton\.js$/, 'export const getChildLogger = () => ({ info() {} });');
      mock(/coinCeremonyAudio\.js$/, 'export const playCoinCue = () => {};');
      mock(/\/api\.mjs$/, 'export const DaysideMediaPath = () => "";');
      mock(/useRewards\.js$/, `export const useRewards = ({ learnerId }) => ({
        view: { learnerId, actions: ['earnings.history'], wallet: { available: 20 } },
      });`);
      mock(/RewardCollection\.jsx$/, 'export const RewardCollection = () => <div id="collection">Collection</div>;');
      mock(/useMarketIntent\.js$/, `const start = async () => ({ state: 'done', intent: { id: 'proof' } });
        export const useMarketIntent = () => ({ start, phase: 'idle' });`);
      mock(/economyAdminApi\.js$/, `import { read } from './market/marketApi.js';
        export const economyAdminApi = { overview: () => read('kids'), kid: () => read('child'), waiting: { freeGrant: async () => ({ ok: true }) } };`);
      mock(/marketApi\.js$/, `
        export const read = async path => {
          const response = await fetch('/api/' + path);
          return { ok: response.ok, status: response.status, value: await response.json() };
        };
        export const waitForIntent = () => {};
        export const marketApi = {
          parent: { overview: () => read('parent'), switches: () => read('switches') },
          openIntent: () => read('reader'), cancelIntent: () => {}, choreDone: async () => ({ ok: true }),
          cashOutQuote: () => read('cashout'),
          people: async () => location.pathname.endsWith('/roster') ? read('roster') : ({ ok: true, value: [{ id: 'one' }, { id: 'two' }] }),
          bank: () => read('account'), previewTransfer: () => read('give'),
          previewDeposit: () => read('save'), arcadeQuote: () => read('game'),
        };`);
    } }],
  });
  const get = ext => bundle.outputFiles.find(file => file.path.endsWith(ext)).text;
  html = `<!doctype html><style>body{margin:0}${get('.css')}</style><div id="root" style="height:100vh"></div><script>${get('.js')}</script>`;
});

const account = { person: 'one', mode: 'live', balances: { silver: 50 }, features: { transfers: true, savings: true, cashOut: true },
  depositOffers: [{ currency: 'silver', id: 'week', term: '1w' }] };
const price = { coins: 1, currency: 'gold', usdPerCoin: 1, expiresAt: '2099-01-01T00:00:00Z', usd: 2, eligible: 12, minCoins: 1 };
const certificate = { kind: 'certificate', id: 'first', amount: { usd: 7 } };
const cases = {
  cashout: ['CashOut', price, '.bank-primary:enabled'],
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
      answer: ({ pathname }) => pathname === '/api/' + name ? replies[calls++].promise : { ...account, instruments: [certificate] } });
    const split = name === 'give' || name === 'save';
    if (split || name === 'cashout') await page.locator('[data-verb=' + name + ']').evaluate(node => node.click());
    await expect.poll(() => calls).toBe(1);
    const held = page.locator('.ds-slot--loading');
    await expect(held).toBeVisible();
    await probe.settle();
    await expect(held.locator('[aria-hidden=true] :is(button,input,a[href],[tabindex="0"])')).toHaveCount(0);
    const anchors = name === 'kids' ? ['.economy-admin-kids h2']
      : name === 'child' ? ['.economy-admin-kid > a']
      : name === 'game' ? ['#collection'] : ['.bank-head h1', '.bank-head button:last-child', '.bank-body'];
    if (name === 'cashout') anchors.push('.bank-screen-head', '.bank-ask', '.bank-list');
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

for (const width of [360, 1440]) for (const name of ['roster', 'reader']) {
  test(`${name} recovers at the door at ${width}`, async ({ page }) => {
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    const code = Promise.withResolvers();
    const replies = [Promise.withResolvers(), Promise.withResolvers()];
    let calls = 0;
    const probe = await openHeld(page, { name, width, url: '/fixture/' + name,
      answer: ({ pathname }) => pathname === '/api/code' ? code.promise
        : pathname === '/api/' + name ? replies[calls++].promise : account });
    const roster = name === 'roster';
    const anchors = roster ? ['.app-container-page', '.app-container-page > .ds-slot, .bank-standalone']
      : ['.bank-door__coins', '.bank-door__face', '.bank-door__grownup'];
    const held = page.locator('.ds-slot--loading');
    await expect(held).toBeVisible();
    await probe.settle();
    const before = await probe.places(anchors);
    if (roster) {
      await expect(held.locator('.bank-door')).toBeVisible();
      code.resolve({});
    }
    await expect.poll(() => calls).toBe(1);
    await probe.settle();
    await expect(held).toBeVisible();
    await expect(held.locator('[aria-hidden=true] :is(button,input,a[href],[tabindex="0"])')).toHaveCount(0);
    const check = async () => {
      await probe.settle();
      probe.expectStill(before, await probe.places(anchors));
    };
    await check();
    replies[0].resolve({ status: 403 });
    await expect(page.getByRole('alert')).toBeVisible();
    await check();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect.poll(() => calls).toBe(2);
    await check();
    replies[1].resolve(roster ? [] : { id: 'synthetic', expiresAt: new Date(Date.now() + 60000).toISOString() });
    if (roster) {
      await expect(page.getByText(/No accounts to show/)).toBeVisible();
      await expect(page.getByText(/finger|scanner|Grown-up/)).toHaveCount(0);
    } else {
      await expect(page.getByText(/put your finger/)).toBeVisible();
    }
    await check();
    await probe.expectNoShift();
    expect(await page.evaluate(() => events.map(e => e.outcome))).toEqual(
      roster ? ['loaded', 'failed', 'empty'] : ['failed', 'loaded']);
    if (!roster) {
      await page.evaluate(() => scans.at(-1)({ matched: true, userId: 'one' }));
      await expect(page.locator('.bank-home:not([aria-hidden])')).toBeVisible();
    }
  });
}

const refreshCases = {
  parent: [cases.parent[1], { ...cases.parent[1], switches: { spending_paused: true } },
    ['.bank-head h1', '.bank-head button:last-child', '.bank-body', '[data-testid=parent-panel]']],
  account: [{ ...account, chores: { items: [{ id: 'task', title: 'Task', state: 'to-do', coins: 1 }] } },
    { balances: { silver: 70 } }, ['.bank-head h1', '.bank-head button:last-child', '.bank-body', '.bank-coins-hero', '.bank-jobs', '.bank-tiles', '.bank-today']],
  child: [{ ...cases.child[1], products: { game: { kind: 'metered' } } },
    { exact: { silver: 70 } }, ['.economy-admin-kid > a', 'table[aria-label=Balances]']],
  cashout: [price, { usd: 3 }, ['.bank-screen-head', '.bank-ask', '.bank-list', '.bank-primary', '.bank-stage']],
};

for (const width of [360, 1440]) for (const [name, [known, patch, anchors]] of Object.entries(refreshCases)) {
  test(`${name} keeps known content through refresh and Retry at ${width}`, async ({ page }) => {
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    const replies = [known, Promise.withResolvers(), Promise.withResolvers()];
    let calls = 0;
    const probe = await openHeld(page, { name, width, url: '/fixture/' + name,
      answer: ({ pathname }) => {
        if (pathname !== '/api/' + name) return { ...account, instruments: [certificate] };
        const next = replies[calls++];
        return next.promise ?? next;
      } });
    if (name === 'cashout') await page.locator('[data-verb=cashout]').evaluate(node => node.click());
    const marker = name === 'parent' ? page.getByRole('switch', { includeHidden: true })
      : name === 'child' ? page.locator('table[aria-label=Balances]')
        : name === 'cashout' ? page.locator('.bank-primary') : page.getByTestId('balance-silver');
    await expect(marker).toBeVisible();
    await probe.settle();
    const before = await probe.places(anchors);
    if (name === 'child') {
      await page.getByRole('button', { name: /Free time/ }).click();
      await page.getByRole('button', { name: 'Give time' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    } else if (name === 'cashout') {
      await marker.click();
      await page.getByRole('dialog').getByText('Back').click();
    } else if (name === 'account') await page.locator('.bank-jobs button').evaluate(node => node.click());
    else await marker.click();
    await expect.poll(() => calls).toBe(2);
    await page.evaluate(() => { window.shifts = []; });
    const check = async (done = false) => {
      await probe.settle();
      await expect(page.locator('.ds-slot--loading')).toHaveCount(0);
      await expect(marker).toContainText(name === 'parent' ? (done ? 'paused' : 'is on')
        : name === 'cashout' ? (done ? '$3' : '$2') : (done ? '70' : '50'));
      if (name === 'cashout') expect(await marker.isEnabled()).toBe(done);
      if (name === 'parent') expect(await marker.evaluate(el => !!el.closest('[inert]'))).toBe(!done);
      const after = await probe.places(anchors);
      probe.expectStill(before, after);
    };
    await check();
    replies[1].resolve({ status: 503 });
    await expect(page.getByText(/Couldn’t refresh/)).toBeVisible();
    await check();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect.poll(() => calls).toBe(3);
    await check();
    replies[2].resolve({ ...known, ...patch });
    await check(true);
    const waits = await page.evaluate(owner => events.filter(e => e.componentId === owner && e.waitType === 'refresh'), cases[name][0]);
    expect(waits.map(e => e.outcome)).toEqual(['failed', 'loaded']);
    expect(waits[0].waitId).not.toBe(waits[1].waitId);
    await probe.expectNoShift();
  });
}

for (const width of [360, 1440]) {
  test(`supervised reader waits for host setup and recovers at ${width}`, async ({ page }) => {
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    const setup = [Promise.withResolvers(), Promise.withResolvers()];
    let calls = 0;
    const probe = await openHeld(page, { name: 'supervised', width, url: '/fixture/supervised',
      answer: ({ pathname }) => pathname === '/api/setup' ? setup[calls++].promise
        : pathname === '/api/reader' ? { id: 'reader', expiresAt: '2099-01-01T00:00:00Z' } : account });
    const anchors = ['.bank-door__coins', '.bank-door__face', '.bank-door__grownup'];
    await expect.poll(() => calls).toBe(1);
    const before = await probe.places(anchors);
    const check = async () => {
      await probe.settle();
      probe.expectStill(before, await probe.places(anchors));
    };
    await check();
    await expect(page.locator('.bank-door__reader.ds-slot--loading')).toBeVisible();
    expect(await page.evaluate(() => events)).toEqual([]);
    setup[0].resolve({ status: 403 });
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByText(/finger is not known|put your finger/)).toHaveCount(0);
    await check();
    await page.getByText('Retry').click();
    await expect.poll(() => calls).toBe(2);
    await check();
    await expect(page.locator('.bank-door__reader.ds-slot--loading')).toBeVisible();
    setup[1].resolve({});
    await expect(page.getByText(/put your finger/)).toBeVisible();
    await check();
    expect(await page.evaluate(() => events.map(e => e.outcome))).toEqual(['failed', 'loaded']);
    await probe.expectNoShift();
    await page.evaluate(() => scans.at(-1)({ matched: true, userId: 'one' }));
    await expect(page.locator('.bank-home:not([aria-hidden])')).toBeVisible();
  });

  test(`cashout expiry holds certificates while replacing a price at ${width}`, async ({ page }) => {
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    const fresh = Promise.withResolvers();
    let calls = 0;
    const probe = await openHeld(page, { name: 'expiry', width, url: '/fixture/cashout',
      answer: ({ pathname }) => pathname !== '/api/cashout' ? { ...account, instruments: [certificate] }
        : calls++ === 0 ? { ...price, expiresAt: new Date(Date.now() + 1500).toISOString() } : fresh.promise });
    await page.locator('[data-verb=cashout]').evaluate(node => node.click());
    const action = page.locator('.bank-primary');
    await expect(action).toBeEnabled();
    await probe.settle();
    const anchors = ['.bank-screen-head', '.bank-ask', '.bank-list', '.bank-primary', '.bank-stage'];
    const before = await probe.places(anchors);
    await page.evaluate(() => { window.shifts = []; });
    await expect.poll(() => calls).toBe(2);
    await expect(action).toBeDisabled();
    await probe.settle();
    probe.expectStill(before, await probe.places(anchors));
    fresh.resolve({ ...price, usd: 3 });
    await expect(action).toContainText('$3');
    await expect(action).toBeEnabled();
    await probe.settle();
    probe.expectStill(before, await probe.places(anchors));
    expect(await page.evaluate(() => events.filter(e => e.componentId === 'CashOut').map(e => [e.waitType, e.outcome])))
      .toEqual([['api', 'loaded'], ['refresh', 'loaded']]);
    await probe.expectNoShift();
  });
}
