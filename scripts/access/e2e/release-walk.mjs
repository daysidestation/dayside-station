// Run only against the disposable installation from serve.mjs. Never export session data.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { surveyKey, surveyPageSize, validSurveyPage } from '../../../shared/contracts/accessSurvey.mjs';
import { installedBuild } from '../../../__backend/src/1_adapters/auth/InstalledBuild.mjs';
import { ask, openBrowser, ORIGIN, readState, sessionFor } from './browser.mjs';

const [, , file, out, shots] = process.argv;
if (!out || process.platform !== 'linux') throw Error('Linux usage: release-walk.mjs STATE OUTPUT');
const state = readState(file);
assert.equal(state.host, 'default.test');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const revision = git('rev-parse', 'HEAD');
const build = installedBuild();
const browser = await openBrowser(state);
const shot = async (page, name) => {
  if (shots) await page.screenshot({ path: join(shots, name + '.png') });
};
const navigation = page => page.getByRole('navigation', { name: 'In this household' });
async function signIn(id) {
  const { page } = await browser.visitor({ height: 1000 });
  page.setDefaultTimeout(90000);
  await page.goto(ORIGIN + '/admin/access', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Username').fill(id);
  await page.getByLabel('Password', { exact: true }).fill(state.passwords[id]);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Username').waitFor({ state: 'detached' });
  return page;
}

async function filters(page) {
  await page.goto(ORIGIN + '/admin/access/actions?group=personal', { waitUntil: 'domcontentloaded' });
  const review = page.locator('.access-catalog-review');
  await review.getByText(/Selected branch — Personal/).waitFor();
  await shot(page, 'personal');
  await review.getByRole('button', { name: 'Review domains, scopes and discrepancies' }).click();
  const select = (label, value) => review.getByLabel(label, { exact: true }).selectOption(value);
  const items = review.locator('article[data-variant]');
  const next = review.getByRole('button', { name: 'Next', exact: true });
  const observations = [];
  for (const [channel, domain, scope] of [
    ['http', 'personal', 'person'], ['http', '', 'person'], ['http', '', 'household'], ['http', '', 'system'],
    ['', '', 'person'], ['', '', 'household'], ['', '', 'system'], ['', '', 'none'],
  ]) {
    await select('Channel', channel);
    await select('Domain', domain);
    await select('Scope', scope);
    await items.first().waitFor();
    if (shots) {
      await review.scrollIntoViewIfNeeded();
      await shot(page, [channel || 'all', domain || 'all', scope].join('-'));
    }
    const ids = [];
    do {
      const batch = await items.evaluateAll(nodes => nodes.map(node => node.dataset.variant));
      assert.ok(batch.length && !ids.includes(batch[0]), 'Pagination stalled');
      ids.push(...batch);
      if (await next.isDisabled()) break;
      await next.click();
      await page.waitForFunction(id => document.querySelector('article[data-variant]')?.dataset.variant !== id, batch[0]);
    } while (true);
    observations.push({ channel, domain, scope, ids });
  }
  await review.getByRole('button', { name: 'Reset review' }).click();
  await page.waitForFunction(() => document.querySelector('.access-catalog-review select')?.value === 'http');
  await review.getByRole('button', { name: /^Discrepancies/ }).click();
  await review.locator('button[aria-pressed="true"]').waitFor();
  const rendered = [];
  let currentPage = 1;
  while (await review.locator('article').count()) {
    rendered.push(...await review.locator('[data-survey]').evaluateAll(nodes => nodes.map(node => node.dataset.survey)));
    if (await next.isDisabled()) break;
    await next.click();
    currentPage++;
    await review.locator('[data-review-page="' + currentPage + '"]').waitFor();
  }
  return { rendered, observations, partial: await review.getByText(/Partial review/).count() > 0 };
}

try {
  const admin = await sessionFor(state, 'admin');
  const get = async path => {
    const result = await ask(state, admin, 'GET', 'admin/access/' + path);
    assert.equal(result.status, 200, path);
    return result.value;
  };
  const { policyRevision, unchecked, invalid, counts } = await get('model');
  const discrepancies = [];
  for (let offset = 0; offset < unchecked.discrepancyCount; offset += surveyPageSize) {
    const result = await get('operation-tree?survey=1&offset=' + offset);
    assert.ok(validSurveyPage(result, offset, unchecked.discrepancyCount), 'Incomplete selector page');
    discrepancies.push(...result.discrepancies);
  }
  const identities = discrepancies.map(surveyKey);
  assert.equal(new Set(identities).size, unchecked.discrepancyCount, 'Incomplete or duplicate survey');
  const { permissions } = await get('permission-tree');
  const scopes = new Map(permissions.map(p => [p.id, p.scope]));
  const catalog = [];
  for (const channel of ['http', 'spa', 'ws', 'job', 'cli']) {
    let offset = 0;
    while (true) {
      const { total, items } = await get('operation-tree?rows=1&channel=' + channel + '&offset=' + offset);
      assert.equal(items.length, Math.min(1000, total - offset));
      for (const { id, owner, group, area, access, action, unchecked, operation, variant } of items) {
        catalog.push({ id, owner, group, area, channel, access, action, unchecked, operation, variant,
          scope: access === 'protected' ? scopes.get(action) : 'none' });
      }
      offset += items.length;
      if (offset === total) break;
    }
  }
  const page = await signIn('admin');
  await navigation(page).waitFor();
  const adminNavigation = await navigation(page).isVisible();
  const view = await filters(page);
  assert.deepEqual([...view.rendered].sort(), identities.sort(), 'Actions survey differs from the administrator read');
  const restricted = await signIn('resident');
  await restricted.getByRole('alert').filter({ hasText: 'Access denied' }).waitFor();
  await shot(restricted, 'restricted');
  const reads = {};
  const surveyReads = {};
  for (const [name, headers] of [['admin', admin], ['resident', await sessionFor(state, 'resident')], ['anonymous', null]]) {
    surveyReads[name] = (await ask(state, headers, 'GET', 'admin/access/operation-tree?survey=1&offset=0')).status;
    reads[name] = (await ask(state, headers, 'GET', 'admin/access')).status;
  }
  const after = await get('model');
  assert.equal(git('rev-parse', 'HEAD'), revision);
  assert.equal(installedBuild(), build);
  const report = { revision, build, dirty: !!git('status', '--porcelain', '--untracked-files=no'),
    assembly: 'serve.mjs', capturedAt: new Date().toISOString(), catalog, ...view, reads,
    adminNavigation,
    restrictedDenied: !await navigation(restricted).count() && !await restricted.locator('.access-catalog-review').count(),
    policyRevision, afterRevision: after.policyRevision, invalid, total: counts.apis + counts.views,
    surveyReads, discrepancies, discrepancyCount: unchecked.discrepancyCount,
    survey: { routes: unchecked.routes, undeclared: unchecked.undeclared, withoutRule: unchecked.withoutRule } };
  writeFileSync(out, JSON.stringify(report) + '\n');
  console.log(JSON.stringify({ revision, reads, survey: report.survey, counts: view.observations.map(o => o.ids.length) }));
} finally {
  await browser.close();
}
