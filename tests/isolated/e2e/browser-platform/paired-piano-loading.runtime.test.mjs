import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

const empty = { checkpoint: null, sequence: 0 };
const active = { checkpoint: { learnerId: 'sample', selection: {} }, sequence: 1 };
const roster = { users: [{ id: 'sample', name: 'Sample' }] };
const config = { parsed: {} };

async function open(page, width, replies) {
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  if (replies.code) await page.route('**/OfficeSheetMusic-*.js', async route => {
    if (await replies.code === 'reject') return route.fulfill({ status: 503, body: '' });
    await route.fallback();
  });
  const events = [];
  page.on('console', message => {
    const fields = message.text().split('[Logger] ui.loading.complete ')[1];
    if (!fields) return;
    const data = JSON.parse(fields);
    if (!['OwnedPiano', 'PianoVisualizer'].includes(data.componentId)) return;
    events.push(data);
    console.log(JSON.stringify({ event: 'ui.loading.complete', data }));
  });
  const start = Promise.withResolvers();
  const screens = { screens: [{ page: 'desk', role: 'main' }, { page: 'other', role: 'sidecar' }],
    ready: true, revision: 1, epoch: 'test' };
  const reads = { checkpoint: 0, roster: 0, config: 0 };
  const probe = await openHeld(page, {
    name: 'paired-piano', width, url: '/screen/desk',
    answer: ({ pathname }) => {
      if (pathname.endsWith('/screens/desk')) return start.promise;
      if (pathname.endsWith('/device/desk/screens')) return screens;
      if (pathname.endsWith('/paired-practice')) { reads.checkpoint++; return replies.checkpoint; }
      if (pathname.endsWith('/piano/users')) { reads.roster++; return replies.roster ?? roster; }
      if (pathname.endsWith('/piano/display-config')) { reads.config++; return replies.config ?? config; }
    },
  });
  let generation = 0;
  let revoke = false;
  await page.route('**/piano/grant', route => {
    const { instanceId, op } = route.request().postDataJSON();
    if (op === 'claim') generation++;
    if (op === 'renew' && revoke) {
      revoke = false;
      return route.fulfill({ status: 403, json: {} });
    }
    return route.fulfill({ json: { instanceId, generation: String(generation), sessionId: 'test', ttlMs: 12000, epoch: 'test', revision: 1 } });
  });
  start.resolve({ screen: 'desk', websocket: { guardrails: { device: 'desk' } }, input: { type: 'keyboard' },
    layout: { children: [{ widget: 'piano', grow: 3 }, { widget: 'clock', grow: 1 }] } });
  const region = page.locator('.screen-widget').first();
  await expect.poll(() => reads.checkpoint).toBe(1);
  await probe.settle();
  const anchors = ['.screen-widget:first-child', '.screen-widget:nth-child(2)', '.screen-widget .flipUnitContainer'];
  const before = await probe.places(anchors);
  async function stable(selectors = anchors, original = before) {
    await probe.settle();
    const after = await probe.places(selectors);
    probe.expectStill(original, after);
    console.log(width, 'movement', Math.max(...selectors.flatMap(key => ['top', 'left'].map(side => Math.abs(after[key][side] - original[key][side])))));
  }
  return { region, reads, probe, stable, change: () => { revoke = true; },
    events, outcomes: id => events.filter(e => e.regionId === id).map(e => e.outcome) };
}

for (const width of [360, 1440]) {
  test('paired checkpoint recovery and revocation ' + width, async ({ page }) => {
    const gate = Promise.withResolvers();
    const replies = { checkpoint: gate.promise };
    const { region, probe, reads, stable, change, outcomes } = await open(page, width, replies);
    const body = region.locator('.ds-slot--loading .ds-slot__body');
    await expect(body.locator('.keyboard-container .ds-skeleton').first()).toBeVisible();
    await expect(body).toHaveCSS('animation-delay', '0.14s');
    await expect(body.locator('button,a[href],input,[tabindex="0"]')).toHaveCount(0);
    const parts = ['.piano-header', '.waterfall-container', '.keyboard-container'];
    const held = await probe.places(parts);
    const retry = Promise.withResolvers();
    replies.checkpoint = retry.promise;
    gate.resolve({ status: 503 });
    await expect(region.getByRole('alert')).toBeVisible();
    await region.getByRole('button', { name: 'Retry' }).press('Enter');
    await expect(region.locator('.ds-slot--loading')).toBeFocused();
    await stable();
    retry.resolve(empty);
    await expect(region.locator('.note-count')).toBeVisible();
    await stable(parts, held);
    await stable();
    expect(reads.checkpoint).toBe(2);
    replies.checkpoint = { status: 403 };
    change();
    await expect(region.getByRole('alert')).toContainText(/access/i, { timeout: 6500 });
    await expect(region.locator('.note-count,button')).toHaveCount(0);
    await page.waitForTimeout(1200);
    expect(reads.checkpoint).toBe(3);
    expect(outcomes('checkpoint')).toEqual(['failed', 'empty', 'failed']);
    await stable();
    await probe.expectNoShift();
  });

  for (const source of ['roster', 'config']) test('active practice waits for ' + source + ' ' + width, async ({ page }) => {
    const gate = Promise.withResolvers();
    const code = Promise.withResolvers();
    const replies = { checkpoint: active, [source]: gate.promise, code: code.promise };
    const { region, probe, stable, outcomes, events, change } = await open(page, width, replies);
    const stage = region.locator('.tetris-fullscreen__stage');
    await expect(stage.locator('.ds-slot--loading .ds-skeleton').first()).toBeVisible();
    await expect(region.getByText('Sample')).toHaveCount(0);
    await expect(stage.locator('[aria-hidden=true] :is(button,input,a[href],[tabindex="0"])')).toHaveCount(0);
    const parts = ['.tetris-fullscreen__stage', '.tetris-fullscreen', '.office-game-chrome__title'];
    const held = await probe.places(parts);
    gate.resolve(source === 'config' ? config : roster);
    await expect(stage.locator('.ds-slot--loaded .ds-slot--loading')).toBeVisible();
    await stable(parts, held);
    code.resolve();
    await expect(stage.locator('.office-sheet-music')).toBeVisible();
    await expect(region.locator('.office-game-chrome__name')).toHaveText('Sample');
    await stable(parts, held);
    await stable();
    expect(outcomes('checkpoint')).toEqual(['loaded']);
    expect(outcomes('practice')).toEqual(['loaded']);
    expect(outcomes('practiceCode')).toEqual(['loaded']);
    expect(events.map(e => e.waitType)).toEqual(['api', 'api', 'code']);
    expect(events.every(e => !e.missing)).toBe(true);
    expect(events[0].visibleMs).toBe(0);
    expect(events.slice(1).every(e => e.visibleMs > 0)).toBe(true);
    if (source === 'roster') {
      const next = Promise.withResolvers();
      replies.checkpoint = next.promise;
      change();
      await expect(region.locator('.ds-slot--loading .keyboard-container')).toBeVisible({ timeout: 6500 });
      await expect(region.getByText('Sample')).toHaveCount(0);
      next.resolve(empty);
      await expect(region.locator('.note-count')).toBeVisible();
      await stable();
      expect(outcomes('checkpoint')).toEqual(['loaded', 'empty']);
    }
    await probe.expectNoShift();
  });
}

for (const width of [360, 1440]) {
  for (const source of ['roster', 'config']) test('practice stops on refused ' + source + ' ' + width, async ({ page }) => {
    const { region, reads, stable, probe } = await open(page, width, { checkpoint: active, [source]: { status: 403 } });
    await expect(region.getByRole('alert')).toContainText('D4');
    await expect(region.getByText('Sample')).toHaveCount(0);
    await expect(region.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await page.waitForTimeout(2100);
    expect(reads[source]).toBe(1);
    await stable();
    await probe.expectNoShift();
  });

  test('practice retries roster and handles empty ' + width, async ({ page }) => {
    const replies = { checkpoint: active, roster: { status: 503 } };
    const { region, reads, stable, probe, outcomes } = await open(page, width, replies);
    const stage = region.locator('.tetris-fullscreen__stage');
    const held = await probe.places(['.tetris-fullscreen__stage', '.office-game-chrome']);
    const retry = Promise.withResolvers();
    replies.roster = retry.promise;
    await stage.getByRole('button', { name: 'Retry' }).press('Enter');
    await expect(stage.locator('.ds-slot--loading')).toBeFocused();
    await stable(Object.keys(held), held);
    retry.resolve({ users: [] });
    await expect(stage.getByRole('status')).toContainText(/No piano profiles.*C4.*D4/);
    await stable();
    expect(reads.roster).toBe(2);
    expect(outcomes('practice')).toEqual(['failed', 'empty']);
    await probe.expectNoShift();
  });
}

for (const width of [360, 1440]) test('MIDI retries profiles and rechecks an ambiguous exit ' + width, async ({ page }) => {
  const replies = { checkpoint: active, roster: { users: [] } };
  const { region, probe, reads, stable, outcomes } = await open(page, width, replies);
  await probe.connected();
  const play = note => probe.send({ topic: 'midi', type: 'note', data: { note, velocity: 80, event: 'note_on' } });
  const profiles = Promise.withResolvers();
  replies.roster = profiles.promise;
  await expect(region.getByRole('status')).toContainText('C4');
  play(60);
  await expect(region.locator('.ds-slot--loading')).toBeVisible();
  await stable();
  expect(reads.roster).toBe(2);
  let exits = 0;
  const checkpoint = Promise.withResolvers();
  replies.checkpoint = checkpoint.promise;
  await page.route('**/paired-practice', route => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    exits++;
    return route.fulfill({ status: 503, json: {} });
  });
  play(62);
  await expect(region.getByRole('alert')).toContainText('piano practice');
  expect(exits).toBe(1);
  profiles.resolve(roster);
  await expect(region.locator('.ds-slot--loading .keyboard-container')).toBeVisible();
  await expect(region.getByText('Sample')).toHaveCount(0);
  await stable();
  checkpoint.resolve(empty);
  await expect(region.locator('.note-count')).toBeVisible();
  await stable();
  expect(reads.checkpoint).toBe(2);
  expect(outcomes('practice')).toEqual(['empty', 'cancelled']);
  expect(outcomes('checkpoint')).toEqual(['loaded', 'empty']);
  await probe.expectNoShift();
});

for (const width of [360, 1440]) {
  for (const outcome of ['failed', 'cancelled']) test('practice code ' + outcome + ' ' + width, async ({ page }) => {
    const code = Promise.withResolvers();
    const replies = { checkpoint: active, code: code.promise };
    const { region, probe, stable, change, events, outcomes } = await open(page, width, replies);
    const stage = region.locator('.tetris-fullscreen__stage');
    await expect(stage.locator('.ds-slot--loaded .ds-slot--loading')).toBeVisible();
    await stable();
    expect(outcomes('practiceCode')).toEqual([]);
    if (outcome === 'failed') {
      // Model the second failure after the shell's one automatic stale-chunk reload.
      await page.evaluate(() => sessionStorage.setItem('dayside.chunkReload.attempted', String(Date.now())));
      code.resolve('reject');
      await expect(stage.getByRole('alert')).toContainText('Sheet Music stopped.');
      await stage.getByRole('button', { name: 'Back to games' }).press('Enter');
    } else {
      replies.checkpoint = empty;
      change();
      await expect(stage).toHaveCount(0, { timeout: 6500 });
      code.resolve();
    }
    await expect(region.locator('.note-count')).toBeVisible({ timeout: 6500 });
    await stable();
    expect(outcomes('practiceCode')).toEqual([outcome]);
    const completion = events.find(e => e.regionId === 'practiceCode');
    expect(completion).toMatchObject({ waitType: 'code', missing: false });
    expect(completion.visibleMs).toBeGreaterThan(0);
    await probe.expectNoShift();
  });
}
