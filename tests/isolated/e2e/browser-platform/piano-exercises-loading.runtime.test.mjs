import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

const step = { id: 'a', title: 'Sample step', order: 1, requirement: { exercise_id: 'sample' } };
const program = { title: 'Sample program', id: 'demo', steps: [step] };
const prior = {
  programs: [{ id: 'previous', steps: [], title: 'Prior track', passed_steps: 1, total_steps: 1, percent: 100 }],
  available_programs: [{ ...program, steps: 1, featured: true }],
};
const seed = { id: 'sample', title: 'Sample seed', category: 'one', level_min: 1, level_max: 4, hands: ['right'], supports: ['free'], form: 'study', variants: 1 };
const catalog = { categories: [], totals: { seeds: 1, variants: 1 }, seeds: [seed] };
const instance = {
  id: 'sample', title: 'Fragment', axes: {}, staff: 'treble', ordering: 'strict', key: 'C', meter: '4/4',
  tempo: { start_bpm: 90, target_bpm: 100 }, level: { free: 1 },
  events: [60, 62].map(midi => ({ id: String(midi), value: 'quarter', notes: [{ midi, hand: 'right' }] })),
};
const answers = {
  '/auth/context': { needsSetup: false, householdId: 'test', user: { sub: 'sample', hid: 'test' }, browserAccess: { signedIn: true, apps: ['piano'] } },
  '/display-config': { parsed: { pianos: { sample: { label: 'Sample' }, other: { label: 'Other' } } } },
  '/piano/users': { users: [{ id: 'sample', name: 'Sample' }, { id: 'other', name: 'Other' }] },
  '/bank/catalog': catalog, '/programs/demo': program, '/bank/sample': seed, '/sample/instances': { instances: [instance] },
  '/sample/instance': instance, '/learning': { programs: [] }, '/enrollments/demo': {},
};

async function open(page, width, path, replies, ...extra) {
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const probe = await openHeld(page, {
    name: 'exercises-' + (path.split(/[/?]/)[1] || 'home'), width, url: '/piano/sample/exercises' + path,
    answer: ({ pathname }) => Object.entries({ ...answers, ...replies }).find(([key]) => pathname.endsWith(key))?.[1],
  });
  const region = page.locator(path.startsWith('/run/') ? '.piano-exercise-run' : '.piano-exercises');
  const anchors = ['.piano-chrome__user', path.startsWith('/run/') ? '.piano-exercise-run__head' : '.piano-exercises__page-head', ...extra];
  await expect(region).toBeVisible();
  await probe.settle();
  const held = await probe.places(anchors);
  const still = async () => {
    await probe.settle();
    const after = await probe.places(anchors);
    probe.expectStill(held, after);
    console.log(width, 'movement', Math.max(...anchors.flatMap(key => ['top', 'left'].map(side => Math.abs(after[key][side] - held[key][side])))));
  };
  return { region, still, probe };
}

for (const width of [360, 1440]) {
  for (const [path, read, empty, message, populated, anchor] of [
    ['/browse', '/bank/catalog', { categories: [], seeds: [], totals: { seeds: 0, variants: 0 } }, 'No authored exercises match', 'Sample seed', '.piano-exercises__filter-panel'],
    ['/program/demo', '/programs/demo', { ...program, steps: [] }, 'No exercises in this program', 'Practice', '.piano-exercises__back'],
    ['/item/sample', '/sample/instances', { instances: [] }, 'No playable variants', 'Practice free', '.piano-exercises__back'],
    ['', '/learning', { programs: [] }, 'Build a practice path', 'Prior track', '.piano-exercises__browse-callout'],
    ['', '/bank/catalog', { categories: [], seeds: [], totals: { seeds: 0, variants: 0 } }, 'No exercises available', 'See all 1', '.piano-exercises__browse-callout'],
    ['/run/sample?program=demo&step=a', '/learning', { programs: [] }, null, 'Second set', '.piano-exercise-run__stage'],
  ]) {
    for (const retry of [true, false]) test(`exercise ${path.split('/')[1] || (read === '/learning' ? 'practice' : 'library')} ${retry ? 'retry' : 'empty'} ${width}`, async ({ page }) => {
      const gate = Promise.withResolvers();
      const replies = { [read]: gate.promise };
      const { region, still, probe } = await open(page, width, path, replies, anchor);
      await expect(region.locator('.ds-slot--loading .ds-skeleton').first()).toBeVisible();
      await expect(region.locator('[aria-hidden="true"] :is(a[href],button:enabled,input:enabled,[tabindex="0"])')).toHaveCount(0);
      if (retry) {
        gate.resolve({ status: 503 });
        await expect(region.getByRole('alert')).toBeVisible();
        await still();
        const again = Promise.withResolvers();
        replies[read] = again.promise;
        await region.getByRole('button', { name: 'Retry' }).press('Enter');
        await expect(region.locator('.ds-slot--loading')).toBeFocused();
        await still();
        const drill = { programs: [{ ...program, steps: [step, { ...step, id: 'b', title: 'Second set' }] }] };
        again.resolve(path.startsWith('/run/') ? drill : read === '/learning' ? prior : answers[read]);
        await expect(region.getByText(populated, { exact: true }).first()).toBeVisible();
      } else {
        gate.resolve(empty);
        if (message) await expect(region.getByText(message)).toBeVisible();
      }
      await expect(region.locator('.ds-slot--loading')).toHaveCount(0);
      await still();
      await probe.expectNoShift();
    });
  }

  for (const read of ['/learning', '/bank/catalog']) test(`enrollment refresh ${read === '/learning' ? 'practice' : 'library'} ${width}`, async ({ page }) => {
    const replies = { '/learning': prior };
    const { region, still, probe } = await open(page, width, '', replies, '.piano-exercises__browse-callout', '.piano-exercises__next');
    const gate = Promise.withResolvers();
    replies[read] = gate.promise;
    await region.getByText('Start program').click();
    await still();
    gate.resolve({ status: 503 });
    await expect(region.getByText('Prior track')).toBeVisible();
    await expect(region.getByText('See all 1')).toBeVisible();
    await expect(region.getByRole('status')).toBeVisible();
    await expect(region.locator('.ds-slot--loading')).toHaveCount(0);
    await still();
    replies[read] = read === '/learning' ? prior : catalog;
    await region.getByText('Retry').click();
    await expect(region.getByRole('status')).toHaveCount(0);
    await expect(region.getByText('Prior track')).toBeVisible();
    await still();
    await probe.expectNoShift();
  });

  test(`first commit and frame after switching players and reversed answers ${width}`, async ({ page }) => {
    const replies = { '/learning': prior };
    const { region, still, probe } = await open(page, width, '', replies, '.piano-exercises__browse-callout');
    await expect(region.getByText('Prior track')).toBeVisible();
    await page.evaluate(() => {
      window.first = {};
      function sample(kind) {
        if (document.querySelector('.piano-exercises h1')?.textContent.startsWith('Other')) {
          window.first[kind] ??= document.body.textContent.includes('Prior track');
        }
      }
      new MutationObserver(() => sample('commit')).observe(document.body, { childList: true, characterData: true, subtree: true });
      requestAnimationFrame(function tick() { sample('frame'); if (!('frame' in window.first)) requestAnimationFrame(tick); });
    });
    const change = async name => {
      await page.locator('.piano-chrome__user').click();
      await page.getByText(name, { exact: true }).first().click();
      await expect(region.locator('h1')).toContainText(name);
    };
    const late = Promise.withResolvers();
    replies['/learning'] = late.promise;
    await change('Other');
    await still();
    expect(await page.evaluate(() => window.first)).toEqual({ commit: false, frame: false });
    const current = Promise.withResolvers();
    replies['/learning'] = current.promise;
    await change('Sample');
    await expect(region.locator('.ds-slot--loading')).toBeVisible();
    current.resolve({ programs: [] });
    await expect(region.getByText('Build a practice path')).toBeVisible();
    late.resolve(prior);
    await still();
    await expect(region.getByText('Prior track')).toHaveCount(0);
    await probe.expectNoShift();
  });
}

for (const width of [360, 1440]) test(`late challenge leaves practice available ${width}`, async ({ page }) => {
  const gate = Promise.withResolvers();
  const replies = { '/learning': gate.promise };
  const { region, still, probe } = await open(page, width, '/item/sample', replies,
    '.piano-exercises__notation-card', '.piano-exercises__detail-actions button');
  await expect(region.getByText('Practice free')).toBeVisible();
  await expect(region.locator('.piano-exercises__variant-panel .ds-slot--loading')).toBeVisible();
  gate.resolve({ status: 503 });
  await expect(region.getByRole('alert')).toBeVisible();
  await still();
  replies['/learning'] = { programs: [{ ...program, steps: [{ ...step, state: 'current' }] }] };
  await region.getByText('Retry').click();
  await expect(region.getByText('Pass challenge')).toBeVisible();
  await still();
  await probe.expectNoShift();
});

async function switchPlayer(page) {
  await page.locator('.piano-chrome__user').click();
  await page.getByText('Other', { exact: true }).first().click();
  await expect(page.locator('.piano-chrome__username')).toHaveText('Other');
}

for (const width of [360, 1440]) {
  for (const via of ['history', 'detail']) test(`filter ownership on ${via} return ${width}`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('piano:exercise-filters:other', 'q=seed');
      // Capture even a transient input write before a later effect repairs it.
      const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      Object.defineProperty(HTMLInputElement.prototype, 'value', {
        ...descriptor,
        set(value) {
          if (window.checkReturn && this.type === 'search' && ['S', 'Sa'].includes(value)) window.filterLeak = true;
          descriptor.set.call(this, value);
        },
      });
    });
    const { region, probe, still } = await open(page, width, '/browse?q=S', {}, '.piano-exercises__filter-panel');
    const box = region.getByRole('searchbox');
    await expect(box).toHaveValue('S');
    await box.fill('Sa');
    await page.goBack();
    await expect(box).toHaveValue('S');
    await page.goForward();
    await expect(box).toHaveValue('Sa');
    if (via === 'detail') {
      await region.getByText('Sample seed').click();
      await expect(region.getByText('Practice free')).toBeVisible();
    }
    await switchPlayer(page);
    if (via === 'history') await expect(box).toHaveValue('seed');
    await page.evaluate(() => { window.checkReturn = true; });
    if (via === 'detail') await region.getByText('Back', { exact: true }).click();
    else await page.goBack();
    await expect(box).toHaveValue('seed');
    await expect(region.getByText('Sample seed')).toBeVisible();
    await still();
    expect(await page.evaluate(() => ({
      exposed: Boolean(window.filterLeak),
      original: localStorage.getItem('piano:exercise-filters:sample') === 'q=Sa',
      current: localStorage.getItem('piano:exercise-filters:other') === 'q=seed',
    }))).toEqual({ exposed: false, original: true, current: true });
    await probe.expectNoShift();
  });

  for (const path of ['', '/program/demo']) test(`held enrollment switch ${path ? 'program' : 'dashboard'} ${width}`, async ({ page }) => {
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    const replies = { '/learning': prior, '/enrollments/demo': first.promise };
    const { region, probe, still } = await open(page, width, path, replies);
    const action = region.getByRole('button', { name: 'Start program' });
    const submit = async () => {
      const sent = page.waitForRequest(request => request.url().endsWith('/enrollments/demo'));
      await action.click();
      await sent;
    };
    await submit();
    await switchPlayer(page);
    await expect(action).toBeEnabled();
    replies['/enrollments/demo'] = second.promise;
    await submit();
    const reads = [];
    page.on('request', request => { if (/\/(learning|bank\/catalog)$/.test(request.url())) reads.push(true); });
    const release = async gate => {
      const response = page.waitForResponse(reply => reply.url().endsWith('/enrollments/demo'));
      gate.resolve({});
      await response;
      await still();
    };
    // Exercise both answer orders. A stale success cannot refresh the current player.
    if (path) {
      await release(second);
      await expect(action).toBeEnabled();
      expect(reads).toHaveLength(1);
      await release(first);
      expect(reads).toHaveLength(1);
    } else {
      await release(first);
      await expect(region.getByText('Starting…')).toBeDisabled();
      expect(reads).toHaveLength(0);
      await release(second);
      await expect(action).toBeEnabled();
      expect(reads).toHaveLength(2);
    }
    await probe.expectNoShift();
  });
}
