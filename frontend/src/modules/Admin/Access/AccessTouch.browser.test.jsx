// @vitest-environment node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { build } from 'vite';
import { createAccessModel } from '../../../../../__capabilities/iam/server/application/AccessModel.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../..');
const shared = path.resolve(root, '../shared');
let browser; let files;

beforeAll(async () => {
  const { output } = await build({ root, configFile: false, logLevel: 'error', publicDir: false,
    resolve: { alias: { '@': path.join(root, 'src'), '@shared-contracts': path.join(shared, 'contracts') } },
    define: { 'process.env.NODE_ENV': '"production"' }, esbuild: { jsx: 'automatic', jsxDev: false },
    build: { write: false, minify: false, cssCodeSplit: false, rollupOptions: { input: path.join(here, 'AccessTouch.browser.fixture.jsx') } } });
  files = output;
  browser = await chromium.launch();
}, 240000);
afterAll(async () => { await browser?.close(); }, 60000);

/**
 * Runs inside a real browser page: what a finger can hit on an Access page, each area with the room its
 * `::before`/`::after` adds. Returns the ones under `least` px, the pairs that meet, and the ones where a tap inside
 * the area lands on something else. Self-contained, so that it can be handed to `page.evaluate`.
 */
function tapAreas({ least = 44, include = '' } = {}) {
  const ROWS = '.access__rows, .access-through, .access-index tbody, .access-tree__row, .access-system__names, .access-about__needs, .access-history__day, .access-over__rows, .access-over__changes, .access-selfcheck';
  const wanted = [`.access :is(${ROWS}) :is(a, button)`, '.access .access-through .mantine-SegmentedControl-label', '.access .access-tree__tick input:not(:disabled)',
    '.access .access-system__all > summary', '.access :is(.access__stuck, .access__limits, .access__retire, .access-dock, .access-head__edit) button',
    '.access :is(.access__section-link, .access-list__new, .access-filters__clear)'].join(', ');
  const targets = [...new Set(document.querySelectorAll(include ? wanted + ', ' + include : wanted))].filter(e => e.checkVisibility({ visibilityProperty: true }) && !e.closest('.mantine-Select-root, .mantine-MultiSelect-root, .access__pager'));
  const anchorOf = e => { let at = e; while (at && getComputedStyle(at).position === 'static') at = at.parentElement; return at ?? document.documentElement; };
  const area = e => {
    const own = e.getBoundingClientRect();
    const box = { left: own.left, top: own.top, right: own.right, bottom: own.bottom };
    for (const pseudo of ['::before', '::after']) {
      const style = getComputedStyle(e, pseudo);
      if (style.content === 'none' || style.content === 'normal' || style.position !== 'absolute') continue;
      const anchor = anchorOf(e);
      const outer = anchor.getBoundingClientRect();
      // Placed from the inside of the anchor's border.
      const edge = side => parseFloat(getComputedStyle(anchor)[`border${side}Width`]) || 0;
      const around = { left: outer.left + edge('Left'), top: outer.top + edge('Top'), right: outer.right - edge('Right'), bottom: outer.bottom - edge('Bottom') };
      const px = side => parseFloat(style[side]) || 0;
      box.left = Math.min(box.left, around.left + px('left')); box.top = Math.min(box.top, around.top + px('top'));
      box.right = Math.max(box.right, around.right - px('right')); box.bottom = Math.max(box.bottom, around.bottom - px('bottom'));
    }
    return box;
  };
  const name = e => `${e.closest('[class*="access-"], [class*="access__"]')?.className.toString().split(' ')[0]} "${(e.getAttribute('aria-label') || e.textContent).trim().slice(0, 40)}"`;
  const size = box => `${Math.round(box.right - box.left)}x${Math.round(box.bottom - box.top)}`;
  const all = targets.map(e => ({ e, box: area(e), dock: Boolean(e.closest('.access-dock')) }));
  const small = all.filter(({ box }) => box.right - box.left < least - 0.5 || box.bottom - box.top < least - 0.5).map(({ e, box }) => `${name(e)} ${size(box)}`);
  const meeting = [];
  all.forEach((one, i) => all.slice(i + 1).forEach(two => {
    // The dock floats over the page, so what is under it is not beside it.
    if (one.dock !== two.dock) return;
    const wide = Math.min(one.box.right, two.box.right) - Math.max(one.box.left, two.box.left);
    const high = Math.min(one.box.bottom, two.box.bottom) - Math.max(one.box.top, two.box.top);
    if (wide > 0.6 && high > 0.6) meeting.push(`${name(one.e)} and ${name(two.e)} by ${wide.toFixed(1)}x${high.toFixed(1)}`);
  }));
  const missed = [];
  for (const { e, dock } of all) {
    if (!dock) e.scrollIntoView({ block: 'center' });
    const box = area(e);
    // Two pixels in, so that a rounded corner is still inside.
    const spots = [[box.left + 2, box.top + 2], [box.right - 2, box.top + 2], [box.left + 2, box.bottom - 2], [box.right - 2, box.bottom - 2]];
    const over = new Set();
    const off = spots.filter(([x, y]) => { const hit = document.elementFromPoint(x, y); const own = hit && (e.contains(hit) || hit.closest('label')?.contains(e)); if (!own && hit) over.add(`${hit.tagName}.${hit.className}`.slice(0, 60)); return !own; });
    if (off.length) missed.push(`${name(e)} ${size(box)} at ${off.length} of 4, under ${[...over].join(' and ')}`);
  }
  const wide = [...document.querySelectorAll('.access-shell *')].filter(e => e.getBoundingClientRect().right > innerWidth + 0.5).map(name);
  return { count: all.length, small, meeting, missed, sideways: document.documentElement.scrollWidth > innerWidth ? wide.slice(0, 5) : [] };
}

async function open(at, width, tight = false, special = null, mapFrame = false, roleLayout = false, fullCatalog = false, beforeFonts = null, readReview = null) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const css = files.find(file => file.fileName.endsWith('.css')).fileName;
  const js = files.find(file => file.isEntry).fileName;
  const font = beforeFonts && Promise.withResolvers();
  await page.route('**/*', async route => {
    const { pathname } = new URL(route.request().url());
    if (font && pathname === '/fonts/ui/roboto-condensed-normal-latin.woff2') await font.promise;
    // The app's own letters. Without them the browser takes the machine's, which are wider and differ from one to the next.
    if (pathname.startsWith('/fonts/ui/')) return route.fulfill({ contentType: pathname.endsWith('.css') ? 'text/css' : 'font/woff2', body: await readFile(path.join(root, 'public/fonts/ui', path.basename(pathname))) });
    const found = files.find(file => '/' + file.fileName === pathname);
    if (found) return route.fulfill({ contentType: found.fileName.endsWith('.css') ? 'text/css' : 'text/javascript', body: found.code ?? found.source });
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><link rel="stylesheet" href="/fonts/ui/ui.css"><link rel="stylesheet" href="/${css}"><body style="margin:0"><div id="root" style="padding:${mapFrame ? 0 : 16}px"></div><script type="module" src="/${js}"></script>` });
  });
  if (readReview) await page.exposeFunction('readReview', readReview);
  if (mapFrame) await page.addInitScript(() => { window.mapFrame = true; });
  if (fullCatalog) {
    await page.addInitScript(() => { window.fullCatalog = true; });
  }
  if (roleLayout) await page.addInitScript(() => { window.roleLayout = true; });
  if (tight) await page.addInitScript(names => { window.tight = names; }, Array.isArray(tight) ? tight : [['Display A', 'A'], ['Tablet B', 'B']]);
  if (['light', 'dark'].includes(special)) await page.addInitScript(scheme => localStorage.setItem('ds-color-scheme', scheme), special);
  else if (special) await page.addInitScript(name => { window[name] = true; }, special);
  await page.goto(`http://access.test/?at=${encodeURIComponent('/admin/access' + at)}`, { waitUntil: font ? 'domcontentloaded' : 'load' });
  const ready = ['failList', 'failGroup'].includes(special) ? '.access-map__problem[role="alert"]' : '.access h1';
  await page.locator(ready).first().waitFor().catch(async () => { await page.close(); throw new Error(`Nothing to measure at ${at}: ${errors.join('; ')}`); });
  if (font) {
    try {
      await beforeFonts(page);
    } catch (error) {
      font.resolve();
      await page.close();
      throw error;
    }
    font.resolve();
  } else {
    await page.waitForTimeout(300);
  }
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => [...document.fonts].some(font => font.family.includes('Roboto Condensed') && font.status === 'loaded'))).toBe(true);
  return page;
}

const openCatalog = (at, width, names = false, special = 'fullCatalog', beforeFonts = null) =>
  open(at, width, names, special, true, false, true, beforeFonts);
const edit = page => page.locator('.access-head__edit button').first().click();
const unfold = page => page.evaluate(() => document.querySelectorAll('.access details').forEach(part => { part.open = true; }));

it('shows the household HTTP response counts at 320 px without clipping', async () => {
  const page = await open('/warnings', 320, false, 'responseCounts');
  try {
    await unfold(page);
    await page.locator('button[aria-controls="already-refused"]').click({ timeout: 10000 });
    const table = page.getByRole('table', { name: 'HTTP responses across the household' });
    await table.waitFor({ timeout: 5000 });
    expect(await table.getByRole('row', { name: /409.*Conflict/ }).innerText()).toContain('110');
    expect(await table.evaluate(element => [...element.querySelectorAll('th, td')].every(cell => {
      const { left, right } = cell.getBoundingClientRect();
      return left >= 0 && right <= window.innerWidth && cell.scrollWidth <= cell.clientWidth + 1;
    }))).toBe(true);
  } finally { await page.close(); }
}, 30000);
const grow = async page => { for (let row = 0; row < 3; row += 1) { await page.evaluate(() => document.querySelectorAll('.access-tree__name[aria-expanded=false]').forEach(closed => closed.click())); await page.waitForTimeout(100); } };

const mapTargets = '.access-map .access-map__body :is(a, button), .access-map .access-map__controls :is(input, select, button)';
async function revealPermission(page, members = false) {
  const permission = page.locator('button[data-focus="finance.reports.read"]');
  await permission.waitFor();
  expect(await permission.getAttribute('aria-expanded')).toBe('true');
  const details = page.locator('.access-map__item[data-open="true"] .access-map__records');
  const toggle = details.getByRole('button', { name: 'Who has it, warnings and changes', exact: true });
  expect(await toggle.getAttribute('aria-expanded')).toBe('false');
  await toggle.tap();
  const callers = details.locator('.access__callers');
  await callers.waitFor();
  expect(await toggle.getAttribute('aria-expanded')).toBe('true');
  const people = callers.getByRole('group', { name: 'People', exact: true });
  const rows = people.getByRole('listitem');
  const expected = ['adult-one', 'adult-two', 'adult-three', 'teen-one'];
  if (members) expected.push('child-one', 'adult-four');
  expect(await rows.count()).toBe(expected.length);
  expect(await rows.locator('.access__row-main a').allTextContents()).toEqual(expected);
  expect(await people.locator('h3 .access__count').textContent()).toBe(String(expected.length));
  expect(await callers.getByText('No screens or services can use it.', { exact: true }).count()).toBe(1);
  return callers;
}

async function revealGroups(page) {
  const groups = page.locator('button.access-map__group');
  expect(await groups.count()).toBe(7);
  for (const id of ['core', 'services', 'media', 'learning', 'wellness', 'money']) {
    const group = groups.and(page.locator('[data-focus="' + id + '"]'));
    expect(await group.getAttribute('aria-expanded')).toBe('false');
    await group.tap();
    expect(await group.getAttribute('aria-expanded')).toBe('true');
    expect(await page.locator('.access-map__rows button.access-map__row').count()).toBe(24);
    await group.tap();
    expect(await group.getAttribute('aria-expanded')).toBe('false');
  }
  await groups.and(page.locator('[data-focus="money"]')).tap();
}

const PAGES = [
  ['the overview', ''], ['people', '/people'], ['screens', '/screens'], ['services', '/services'], ['roles', '/roles'],
  ['permissions', '/permissions', revealGroups], ['warnings', '/warnings', unfold], ['history', '/history'], ['system, with its jobs by name', '/system', unfold],
  ['a person', '/person/adult-three', grow], ['a person in Edit', '/person/adult-three', async page => { await edit(page); await unfold(page); }],
  ['a role', '/role/helper', grow], ['a role in Edit', '/role/helper', async page => { await edit(page); await grow(page); }],
  ['a screen', '/screen/screen-a', unfold], ['a permission', '/permission/finance.reports.read', revealPermission],
  ['two screens that share an area', '/screens', null, true], ['groups with several people', '/people', null, true], ['roles held by groups', '/roles', null, true],
];

it.each(PAGES.flatMap(([what, at, first, tight]) => [390, 320].map(width => [what, width, at, first, tight])))('gives every row link and small button of %s 44 px to itself at %i px', async (_what, width, at, first, tight) => {
  const map = first === revealGroups || first === revealPermission;
  const page = map ? await openCatalog(at, width) : await open(at, width, tight);
  try {
    await first?.(page);
    if (!map) await page.waitForTimeout(200);
    const { count, ...found } = await page.evaluate(tapAreas, { include: map ? mapTargets : '' });
    expect(count).toBeGreaterThan(0);
    expect(found).toEqual({ small: [], meeting: [], missed: [], sideways: [] });
  } finally { await page.close(); }
}, 60000);

async function checkPermissionSource(page, names) {
  const from = new Map(names || []);
  const role = from.get('tutor') ?? 'tutor';
  const parent = from.get('parent') ?? 'parent';
  const callers = await revealPermission(page, parent === 'member');
  const person = role === 'admin' ? 'adult-two' : 'adult-one';
  const links = callers.locator('li').filter({ has: page.getByRole('link', { name: person, exact: true }) }).locator('.access__row-why');
  expect(await links.getByRole('link').allTextContents()).toEqual([
    role === 'admin' ? 'Administrator' : role, parent === 'member' ? 'Member' : parent,
  ]);
  expect(await links.getByRole('link').evaluateAll(nodes => nodes.map(node => node.getAttribute('href')))).toEqual([
    '/admin/access/role/' + role, '/admin/access/role/' + parent,
  ]);
  const reason = await links.innerText();
  expect(reason).toContain('through role');
  expect(reason).toContain('from its parent role');
  if (parent !== 'member') expect(reason).toContain('finance.*');
  const alternate = await callers.locator('li').filter({ hasText: 'teen-one' }).innerText();
  expect(alternate).toContain(parent === 'member' ? 'Member' : 'grant-7');
}

const LONG_ROLE = [['tutor', 'tutor-for-the-older-ones']];
// One reason can name two roles, and a built-in one is shown by its name, with its id after it: the role, and the parent it comes from.
it.each([
  ['a person', '/person/adult-three', '.access-tree__through', [[600, 1], [390, null], [320, 2]]],
  // Under the name it has the whole width: only a long role takes the second to a line of its own.
  ['a permission', '/permission/finance.reports.read', '.access__row-why', [[600, 1], [390, 1], [320, 1]]],
  ['a permission, under a long name,', '/permission/finance.reports.read', '.access__row-why', [[390, 2], [320, 2]], LONG_ROLE],
  ...[['the first', [['tutor', 'admin']]], ['only the parent', [['parent', 'member']]], ['both', [['tutor', 'admin'], ['parent', 'member']]]].flatMap(([which, names]) => [
    [`a person, ${which} built in,`, '/person/adult-three', '.access-tree__through', [[390, null], [320, null]], names],
    [`a permission, ${which} built in,`, '/permission/finance.reports.read', '.access__row-why', [[390, null], [320, null]], names]]),
].flatMap(([what, at, cell, widths, names]) => widths.map(([width, lines]) => [what, width, at, cell, lines, names])))('gives each of two roles in one reason on %s an area of its own at %i px', async (_what, width, at, cell, lines, names) => {
  const permission = cell === '.access__row-why';
  const page = permission ? await openCatalog(at, width, names, 'twoRoles') : await open(at, width, names, 'twoRoles');
  try {
    if (permission) await checkPermissionSource(page, names);
    else await grow(page);
    const tops = await page.evaluate(where => [...document.querySelectorAll(where)].map(each => [...each.querySelectorAll('a')].map(link => Math.round(link.getBoundingClientRect().top))).find(links => links.length > 1), cell);
    expect(tops).toHaveLength(2);
    if (lines) {
      const reason = permission && await page.locator('.access__row-ways').first().evaluate(el => ({
        width: el.clientWidth, text: el.textContent, size: getComputedStyle(el).fontSize,
        parts: [...el.querySelectorAll('a, .access__row-extra')].map(node => node.getBoundingClientRect().width),
      }));
      expect(new Set(tops).size, JSON.stringify({ tops, reason })).toBe(lines);
    }
    const { count, ...found } = await page.evaluate(tapAreas, {});
    expect(count).toBeGreaterThan(0);
    expect(found).toEqual({ small: [], meeting: [], missed: [], sideways: [] });
  } finally { await page.close(); }
}, 60000);

// "Gets access through": a role under its name, held through a group. Only the built-in roles have names so far, and the
// longest ends before the words that lead to the group; the page is given a longer one, which reaches over the group's link.
const THROUGH_GROUP = [['reader', 'admin'], ['policy.weekend-helpers', 'policy.garden']];
it.each(['View', 'Edit'].flatMap(how => [390, 320].map(width => [how, width])))('gives a named role and the group it comes through an area each, in %s at %i px', async (how, width) => {
  const page = await open('/person/adult-four', width, THROUGH_GROUP);
  try {
    if (how === 'Edit') await edit(page);
    await page.evaluate(() => document.querySelectorAll('.access-through__value .access__named > a').forEach(link => { if (link.textContent === 'Administrator') link.textContent = 'Keeper of the garden and shed'; }));
    await page.waitForTimeout(200);
    const tops = await page.evaluate(() => [...document.querySelectorAll('.access-through__value')].filter(value => value.querySelector('.access__named') && value.querySelector('.access-through__note a'))
      .map(value => [...value.querySelectorAll('a')].map(link => link.getBoundingClientRect().top))[0]);
    expect(tops).toHaveLength(2);
    expect(tops[1] - tops[0]).toBeGreaterThan(15);
    const { count, ...found } = await page.evaluate(tapAreas, {});
    expect(count).toBeGreaterThan(0);
    expect(found).toEqual({ small: [], meeting: [], missed: [], sideways: [] });
  } finally { await page.close(); }
}, 60000);

it.each([390, 320])('keeps the areas of two short names that want attention on the page and apart at %i px', async width => {
  const page = await open('/screens', width, false, 'twoUnpaired');
  try {
    const names = page.locator('.access-about__who a');
    expect(await names.allTextContents()).toEqual(['A', 'B']);
    const { count, ...found } = await page.evaluate(tapAreas, {});
    expect(count).toBeGreaterThan(0);
    expect(found).toEqual({ small: [], meeting: [], missed: [], sideways: [] });
  } finally { await page.close(); }
}, 60000);

// At a desk the frame leaves the page 1116 px of a window of 1440, and 776 px of one of 1100.
it.each([[1440, 1116], [1100, 776]].flatMap(([width, room]) => ['adult-three', 'adult-two'].map(id => [id, width, room])))('says on one line how each thing stands for %s in Edit at %i px, and makes no row higher for it', async (id, width, room) => {
  const page = await open('/person/' + id, width);
  try {
    await page.evaluate(px => { const box = document.getElementById('root'); box.style.boxSizing = 'content-box'; box.style.width = px + 'px'; }, room);
    await edit(page);
    await page.getByRole('button', { name: id === 'adult-two' ? 'Make a member' : 'Make an administrator' }).waitFor();
    const heights = () => page.evaluate(() => [...document.querySelectorAll('.access-through--edit > .access-through__row')].map(row => Math.round(row.getBoundingClientRect().height)));
    const now = await heights();
    const rows = await page.evaluate(() => [...document.querySelectorAll('.access-through--edit > .access-through__row')].map(row => {
      const lines = part => { const range = document.createRange(); range.selectNodeContents(part); return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size; };
      const state = row.querySelector('.access-through__state');
      return { says: state?.textContent ?? '', lines: state?.textContent ? lines(state) : 0 };
    }));
    const said = rows.filter(row => row.says);
    expect(said.length).toBeGreaterThan(1);
    expect(said.filter(row => row.lines !== 1)).toEqual([]);
    // Against the words in a column of their own, squeezed into what the value and the buttons leave: no row gains a line. (Two lines
    // of the description are 3 px higher than two of the smaller words.)
    await page.evaluate(() => document.querySelectorAll('.access-through--edit .access-through__value > .access-through__state').forEach(state => state.parentElement.after(state)));
    await page.addStyleTag({ content: '#root .access-through--edit { grid-template-columns: fit-content(150px) fit-content(62%) minmax(0, 1fr) auto; } #root .access-through--edit .access-through__state { display: inline; white-space: normal; }' });
    const squeezed = await heights();
    expect(now.map((height, i) => [height, squeezed[i]]).filter(([height, was]) => height > was + 4)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  } finally { await page.close(); }
}, 60000);

it.each([1440, 1100])('sets the fields of a new role at one height at %i px, though one help is a line longer', async width => {
  const page = await open('/roles/new', width);
  try {
    await page.getByRole('textbox', { name: /^Name/ }).fill('Night watch over the whole garden and the shed');
    const tops = await page.evaluate(() => [...document.querySelectorAll('.access__form--role > .mantine-InputWrapper-root > .mantine-Input-wrapper')].map(field => Math.round(field.getBoundingClientRect().top)));
    expect(tops).toHaveLength(2);
    expect(tops[0]).toBe(tops[1]);
  } finally { await page.close(); }
}, 60000);

it.each([320, 390])('keeps two one-letter role links apart on a permission at %i px', async width => {
  const names = [['tutor', 'A'], ['parent', 'B']];
  const page = await openCatalog('/permission/finance.reports.read', width, names, 'twoRoles');
  try {
    await checkPermissionSource(page, names);
    const { count, ...found } = await page.evaluate(tapAreas, {});
    expect(count).toBeGreaterThanOrEqual(6);
    expect(found).toEqual({ small: [], meeting: [], missed: [], sideways: [] });
  } finally { await page.close(); }
}, 60000);

it.each([[390, 0, false], [320, 0, false], [390, 44, LONG_ROLE], [320, 44, LONG_ROLE]])('puts why somebody can use it under the name at %i px, its two links %i px apart', async (width, apart, names) => {
  const page = await openCatalog('/permission/finance.reports.read', width, names, 'twoRoles');
  try {
    await checkPermissionSource(page, names);
    const rows = await page.evaluate(() => [...document.querySelectorAll('.access__callers li')].map(row => {
      const [name, why] = [...row.children].map(part => { const range = document.createRange(); range.selectNodeContents(part); return [...range.getClientRects()].filter(rect => rect.width); });
      const links = [...row.querySelectorAll('.access__row-why a')].map(link => link.getBoundingClientRect().top);
      return { under: Math.min(...why.map(rect => rect.top)) - Math.max(...name.map(rect => rect.bottom)), left: Math.min(...why.map(rect => rect.left)) - Math.min(...name.map(rect => rect.left)),
        links, starts: [...row.querySelectorAll('.access__row-extra')].map(part => part.getBoundingClientRect().left - row.getBoundingClientRect().left) };
    }));
    expect(rows.length).toBeGreaterThan(2);
    for (const { under, left } of rows) { expect(under).toBeGreaterThan(-3); expect(under).toBeLessThan(9); expect(Math.abs(left)).toBeLessThan(1); }
    const { links: [first, second], starts } = rows.find(row => row.links.length > 1);
    if (apart) expect(Math.abs(starts[0])).toBeLessThan(1);
    expect(Math.abs(second - first - apart), JSON.stringify(rows)).toBeLessThan(4);
  } finally { await page.close(); }
}, 60000);

it.each([1440, 390, 320])('says of the id of a new role on one line at %i px, before and after there is a name', async width => {
  const page = await open('/roles/new', width);
  try {
    const field = page.getByRole('textbox', { name: /^Name/ });
    const lines = () => page.evaluate(() => { const help = document.querySelector('.access__form--role .mantine-InputWrapper-description'); const range = document.createRange(); range.selectNodeContents(help);
      return { says: help.textContent, lines: Math.round(help.getBoundingClientRect().height / parseFloat(getComputedStyle(help).lineHeight)) }; });
    expect(await lines()).toEqual({ says: 'The ID is made from the name.', lines: 1 });
    await field.fill('Night watch');
    expect(await lines()).toEqual({ says: 'Its ID will be night-watch and never changes.', lines: 1 });
  } finally { await page.close(); }
}, 60000);

it.each([320, 390, 600, 1440])('gives every API method its own target and a readable path at %i px', async width => {
  const page = await openCatalog('/apis?q=media.queue', width);
  try {
    const tree = page.getByRole('region', { name: 'Media', exact: true });
    const get = tree.getByRole('link', { name: 'GET media.queue.get', exact: true });
    const post = tree.getByRole('link', { name: 'POST media.queue.post', exact: true });
    await get.waitFor();
    expect(await tree.locator('.access-map__api > code').allTextContents()).toEqual(['/media/queue', '/media/queue/:id']);
    const links = tree.locator('.access-map__pair > a');
    const requests = [
      ['GET', 'get'], ['POST', 'post'], ['PUT', 'put'], ['DELETE', 'delete'],
      ['GET', 'get.one'], ['PUT', 'put.one'], ['DELETE', 'delete.one'],
    ];
    expect(await links.count()).toBe(7);
    for (const [i, [verb, id]] of requests.entries()) {
      const link = links.nth(i);
      const path = i < 4 ? '/media/queue' : '/media/queue/:id';
      expect(await link.getAttribute('aria-label')).toBe(verb + ' media.queue.' + id);
      expect(await link.locator('.access-map__method').innerText()).toBe(verb);
      const description = await link.evaluate(el => document.getElementById(el.getAttribute('aria-describedby')).textContent);
      expect(description).toBe(path);
      expect(await link.evaluate(el => el.closest('.access-map__pair').innerText)).toContain(
        verb === 'GET' ? 'media.queue.read' : 'media.queue.write');
    }
    const widths = await tree.locator('.access-map__pair > a .access-map__method').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
    expect(widths).toHaveLength(7);
    expect(new Set(widths).size).toBe(1);
    const styles = await tree.locator('.access-map__pair > a .access-map__method').evaluateAll(nodes => nodes.map(node => {
      const style = getComputedStyle(node);
      return [style.color, style.backgroundColor, style.borderColor].join(' ');
    }));
    // A method opens its description. It has no action or selection colour.
    expect(new Set(styles).size).toBe(1);
    const { count, ...found } = await page.evaluate(tapAreas, { include: '.access-map__pair > a, .access-map__group, .access-map__controls :is(input, select, button)' });
    expect(count).toBeGreaterThanOrEqual(7);
    expect(found).toEqual({ small: [], meeting: [], missed: [], sideways: [] });
    await post.tap();
    await expectEntry(page, 'media.queue.post', '/api/v1/media/queue', 'POST');
    expect(new URL(page.url()).searchParams.get('operation')).toBe('media.queue.post');
    if (width === 1440) {
      await page.mouse.move(0, 0);
      expect(await post.getAttribute('aria-current')).toBe('page');
      const backgrounds = await tree.locator('.access-map__pair > a .access-map__method').evaluateAll(nodes =>
        nodes.map(node => [node.closest('a').hasAttribute('aria-current'), getComputedStyle(node).backgroundColor]));
      const normal = new Set(backgrounds.filter(([selected]) => !selected).map(([, fill]) => fill));
      expect(normal.size).toBe(1);
      expect(normal.has(backgrounds.find(([selected]) => selected)[1])).toBe(false);
    }
  } finally { await page.close(); }
}, 60000);

it.each([320, 390, 600, 1440])('aligns the Views filter and selector within their own pane at %i px', async width => {
  const page = await openCatalog('/views', width);
  try {
    const nav = page.locator('.access-map__controls');
    const search = nav.getByRole('searchbox', { name: 'Find an action, API or page', exact: true });
    const rules = nav.getByRole('combobox', { name: 'Rules', exact: true });
    const looking = nav.getByRole('combobox', { name: 'Looking at', exact: true });
    const title = await nav.getByRole('heading', { name: 'Actions', exact: true, level: 1 }).boundingBox();
    const field = await search.boundingBox();
    const select = await rules.boundingBox();
    const picker = await looking.boundingBox();
    expect(Math.min(field.height, select.height, picker.height)).toBeGreaterThanOrEqual(44);
    if (width < 1440) {
      const show = nav.getByRole('combobox', { name: 'Show', exact: true });
      expect(await show.inputValue()).toBe('pages');
      const mode = await show.boundingBox();
      expect(Math.abs(mode.y - picker.y)).toBeLessThan(1);
      expect(Math.abs(field.x - title.x)).toBeLessThan(1);
      expect(Math.abs(field.x - select.x)).toBeLessThan(1);
      expect(Math.abs(field.width - select.width)).toBeLessThan(1);
      expect(Math.abs(field.x - mode.x)).toBeLessThan(1);
      expect(Math.abs(field.x + field.width - picker.x - picker.width)).toBeLessThan(1);
    } else {
      expect(await nav.getByRole('button', { name: 'Pages', exact: true }).getAttribute('aria-pressed')).toBe('true');
      const mode = await nav.getByRole('group', { name: 'Show', exact: true }).boundingBox();
      expect(Math.abs(field.y - picker.y)).toBeLessThan(1);
      expect(Math.abs(field.y - mode.y - mode.height + field.height)).toBeLessThan(1);
      expect(Math.abs(select.x - title.x)).toBeLessThan(1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.locator('.ds-chrome__main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await expectFilterFit(looking);
    await expectFilterFit(rules);
    if (width < 1440) await expectFilterFit(nav.getByRole('combobox', { name: 'Show', exact: true }));
    const controls = await page.evaluate(tapAreas, { include: '.access-map__controls :is(input, select, button)' });
    expect(controls.count).toBeGreaterThanOrEqual(4);
    expect(controls).toMatchObject({ small: [], meeting: [], missed: [], sideways: [] });
    await search.fill('/media/detail/:id');
    const row = page.locator('button[data-focus="browser.media.detail"]');
    await row.waitFor();
    expect(await row.innerText()).toContain('/media/detail/:id');
    expect(await row.innerText()).toContain('Read media items');
    expect(await page.locator('.access-map__row').count()).toBe(1);
    await rules.selectOption('open');
    await page.getByText(/No matches/).waitFor();
    expect(await row.count()).toBe(0);
    await rules.selectOption('');
    await row.waitFor();
    expect(await search.inputValue()).toBe('/media/detail/:id');
  } finally { await page.close(); }
}, 60000);

async function expectEntry(page, id, address, method) {
  const entry = page.locator('.access-map__entry');
  await entry.getByText(id, { exact: true }).waitFor();
  expect(await entry.count()).toBe(1);
  expect(await entry.locator('.access-map__entry-title code').innerText()).toBe(address);
  if (method) expect(await entry.locator('.access-map__entry-title .access-map__method').innerText()).toBe(method);
  return entry;
}

async function expectVisibleSelection(page, control, group = 'media') {
  const groups = page.getByRole('navigation', { name: 'Groups', exact: true });
  const active = groups.locator('button[data-focus="' + group + '"]');
  await active.waitFor();
  expect(await active.getAttribute('aria-expanded')).toBe('true');
  expect(await control.getAttribute('aria-current')).toBe('page');
  const bounds = await control.evaluate(el => {
    const main = el.closest('.ds-chrome__main');
    const box = el.getBoundingClientRect();
    const top = Math.max(...['.access-bar', '.access-map__mode', '.access-map__controls']
      .map(selector => document.querySelector(selector).getBoundingClientRect().bottom));
    const bottom = Math.min(innerHeight, main.getBoundingClientRect().bottom);
    return { above: top - box.top, below: box.bottom - bottom, height: box.height, scroll: main.scrollTop, top, bottom,
      hit: el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) };
  });
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  expect(bounds.above, JSON.stringify(bounds)).toBeLessThanOrEqual(1);
  expect(bounds.below, JSON.stringify(bounds)).toBeLessThanOrEqual(1);
  expect(bounds.hit).toBe(true);
}

it('reveals a deep API result after navigating from Search access and restores People on Back', async () => {
  const page = await openCatalog('/people?q=adult', 1440);
  try {
    const search = page.getByRole('searchbox', { name: 'Search access', exact: true });
    const list = page.getByRole('table');
    await list.waitFor();
    const before = await list.locator('tbody tr').count();
    expect(before).toBe(4);
    const beforeNames = await list.locator('tbody th a').allTextContents();
    expect(beforeNames.every(name => name.startsWith('adult-'))).toBe(true);
    await search.fill('media.queue.get');
    const result = page.getByRole('region', { name: 'Search results' })
      .locator('a[href="/admin/access/operation/media.queue.get"]');
    await result.waitFor();
    expect(await result.innerText()).toContain('GET /api/v1/media/queue');
    await result.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL('**/admin/access/operation/media.queue.get');
    await expectEntry(page, 'media.queue.get', '/api/v1/media/queue', 'GET');
    const get = page.getByRole('link', { name: 'GET media.queue.get', exact: true });
    await expectVisibleSelection(page, get);
    expect(await page.locator('.access-map__body [aria-current="page"]').count()).toBe(1);
    await page.goBack();
    await page.waitForURL('**/admin/access/people?q=adult');
    await list.waitFor();
    expect(await list.locator('tbody tr').count()).toBe(before);
    expect(await list.locator('tbody th a').allTextContents()).toEqual(beforeNames);
    expect(await page.locator('.access-map__entry').count()).toBe(0);
  } finally { await page.close(); }
}, 60000);

it('reveals a far Station core method on a real Search access push from People', async () => {
  const page = await openCatalog('/actions', 1440, false, 'light');
  try {
    const nav = page.getByRole('navigation', { name: 'Access', exact: true });
    await nav.getByRole('link', { name: 'People', exact: true }).click();
    await page.waitForURL('**/admin/access/people');
    const list = page.getByRole('table');
    await list.waitFor();
    const names = await list.locator('tbody th a').allTextContents();
    expect(names.length).toBeGreaterThan(0);
    const search = page.getByRole('searchbox', { name: 'Search access', exact: true });
    await search.fill('hardware.limits.get');
    const result = page.getByRole('region', { name: 'Search results' })
      .locator('a[href="/admin/access/operation/hardware.limits.get"]');
    await result.waitFor();
    expect(await result.innerText()).toContain('GET /api/v1/hardware/limits');
    await result.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL('**/admin/access/operation/hardware.limits.get');
    await expectEntry(page, 'hardware.limits.get', '/api/v1/hardware/limits', 'GET');
    const region = page.getByRole('region', { name: 'Station core', exact: true });
    const get = region.getByRole('link', { name: 'GET hardware.limits.get', exact: true });
    await get.waitFor();
    const depth = await get.evaluate(el => el.getBoundingClientRect().top - el.closest('section[aria-label]').getBoundingClientRect().top);
    expect(depth).toBeGreaterThan(1024);
    expect(await page.locator('.access-map__body [aria-current="page"]').count()).toBe(1);
    await expectVisibleSelection(page, get, 'core');
    await page.goBack();
    await page.waitForURL('**/admin/access/people');
    await list.waitFor();
    expect(await list.locator('tbody th a').allTextContents()).toEqual(names);
    expect(await page.locator('.access-map__entry').count()).toBe(0);
  } finally { await page.close(); }
}, 60000);

async function openWithLateFont(interrupt) {
  return openCatalog('/operation/media.queue.get', 1440, false, 'fullCatalog', async page => {
    const get = page.getByRole('link', { name: 'GET media.queue.get', exact: true });
    await get.waitFor();
    await page.waitForFunction(() => document.querySelector('.ds-chrome__main').scrollTop > 0
      && [...document.fonts].some(font => font.family.includes('Roboto Condensed') && font.status === 'loading'));
    await expectVisibleSelection(page, get);
    await interrupt?.(page, get);
  });
}

it('keeps the selected API visible when Roboto Condensed loads after the first reveal', async () => {
  const page = await openWithLateFont();
  try {
    await expectVisibleSelection(page, page.getByRole('link', { name: 'GET media.queue.get', exact: true }));
  } finally { await page.close(); }
}, 60000);

it('respects a wheel scroll away from the selected API before Roboto Condensed loads', async () => {
  const page = await openWithLateFont(async (page, get) => {
    const main = page.locator('.ds-chrome__main');
    const top = await main.evaluate(el => el.scrollTop);
    await get.hover();
    await page.mouse.wheel(0, 140);
    await page.waitForFunction(before => document.querySelector('.ds-chrome__main').scrollTop > before, top);
  });
  try {
    const get = page.getByRole('link', { name: 'GET media.queue.get', exact: true });
    expect(await get.evaluate(el => el.getBoundingClientRect().bottom))
      .toBeLessThan(await page.locator('.access-map__controls').evaluate(el => el.getBoundingClientRect().bottom));
  } finally { await page.close(); }
}, 60000);

it('shows the selected method on a deep link, and holds the side list still between adjacent methods', async () => {
  const page = await openCatalog('/operation/media.queue.get', 1440);
  try {
    const address = '/api/v1/media/queue';
    const entry = await expectEntry(page, 'media.queue.get', address, 'GET');
    const get = page.getByRole('link', { name: 'GET media.queue.get', exact: true });
    const post = page.getByRole('link', { name: 'POST media.queue.post', exact: true });
    await expectVisibleSelection(page, get);
    const records = entry.getByRole('button', { name: 'Who has it, warnings and changes' });
    await records.click();
    const callers = entry.locator('.access__callers');
    const empty = callers.getByText('No services can use it.', { exact: true });
    await empty.waitFor();
    expect(await callers.getByRole('group', { name: 'People' }).getByRole('listitem').count()).toBe(6);
    const first = await callers.locator('h3').first().boundingBox();
    const notice = await empty.boundingBox();
    expect(Math.abs(first.y - notice.y), JSON.stringify({ first, notice, width: (await callers.boundingBox()).width })).toBeLessThan(2);
    await records.click();
    await post.scrollIntoViewIfNeeded();
    expect(await post.getAttribute('aria-current')).toBeNull();
    const list = page.getByRole('region', { name: 'Media', exact: true });
    const groups = page.getByRole('navigation', { name: 'Groups', exact: true });
    const main = page.locator('.ds-chrome__main');
    const before = await list.elementHandle();
    const sidebar = await groups.elementHandle();
    const top = await main.evaluate(el => el.scrollTop);
    const sideTop = await groups.evaluate(el => el.scrollTop);
    const position = await post.boundingBox();
    await post.click();
    await expectEntry(page, 'media.queue.post', address, 'POST');
    expect(new URL(page.url()).searchParams.get('operation')).toBe('media.queue.post');
    expect(await before.evaluate(el => el.isConnected)).toBe(true);
    expect(await sidebar.evaluate(el => el.isConnected)).toBe(true);
    expect(await main.evaluate(el => el.scrollTop)).toBe(top);
    expect(await groups.evaluate(el => el.scrollTop)).toBe(sideTop);
    expect(await post.boundingBox()).toEqual(position);
    expect(await post.evaluate(el => document.activeElement === el)).toBe(true);
    expect(await get.getAttribute('aria-current')).toBeNull();
    await expectVisibleSelection(page, post);
  } finally { await page.close(); }
}, 60000);

it('keeps the current scroll position when tapping a sibling of a legacy API at desktop width', async () => {
  const page = await openCatalog('/operation/media.queue.get', 1440);
  try {
    const address = '/api/v1/media/queue';
    await expectEntry(page, 'media.queue.get', address, 'GET');
    const list = page.getByRole('region', { name: 'Media', exact: true });
    const get = list.getByRole('link', { name: 'GET media.queue.get', exact: true });
    const post = list.getByRole('link', { name: 'POST media.queue.post', exact: true });
    await expectVisibleSelection(page, get);
    const main = page.locator('.ds-chrome__main');
    const original = await list.elementHandle();
    await post.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.activeElement?.blur());
    const position = await post.boundingBox();
    const before = await main.evaluate(el => el.scrollTop);
    expect(before).toBeGreaterThan(0);
    await post.tap();
    await expectEntry(page, 'media.queue.post', address, 'POST');
    expect(await original.evaluate(el => el.isConnected)).toBe(true);
    expect(await main.evaluate(el => el.scrollTop)).toBe(before);
    expect(await post.boundingBox()).toEqual(position);
    expect(await get.getAttribute('aria-current')).toBeNull();
    expect(await list.locator('[aria-current="page"]').count()).toBe(1);
    await expectVisibleSelection(page, post);
  } finally { await page.close(); }
}, 60000);

it('keeps the desktop Groups sidebar and page rows on an exact browser entry', async () => {
  const page = await openCatalog('/actions?mode=pages&operation=browser.media', 1440);
  try {
    const entry = await expectEntry(page, 'browser.media', '/media');
    const media = page.locator('button[data-focus="browser.media"]');
    const detail = page.locator('button[data-focus="browser.media.detail"]');
    await expectVisibleSelection(page, media);
    expect(await entry.innerText()).toContain('media.items.read');
    expect(await detail.innerText()).toContain('/media/detail/:id');
    await detail.focus();
    await page.keyboard.press('Enter');
    await expectEntry(page, 'browser.media.detail', '/media/detail/:id');
    await expectVisibleSelection(page, detail);
    expect(await detail.evaluate(el => document.activeElement === el)).toBe(true);
    expect(await media.getAttribute('aria-current')).toBeNull();
    expect(new URL(page.url()).searchParams.get('mode')).toBe('pages');
  } finally { await page.close(); }
}, 60000);

it.each([[900, 'dark'], [1440, 'light']])('opens a named action and its exact variant from a role with Enter at %i px in %s', async (width, scheme) => {
  const page = await openCatalog('/role/owner?q=media.items.read', width, false, scheme);
  try {
    expect(await page.locator('html').getAttribute('data-mantine-color-scheme')).toBe(scheme);
    const role = page.getByRole('combobox', { name: 'Looking at' });
    const row = page.locator('button[data-focus="media.items.read"]');
    await row.waitFor();
    expect(await role.inputValue()).toBe('role:owner');
    expect(await row.innerText()).toContain('Read media items');
    expect(await row.innerText()).toContain('In this role');
    await row.focus();
    await page.keyboard.press('Enter');
    const parent = page.locator('.access-map__item[data-open="true"]');
    const source = parent.locator('.access-map__sources > div').filter({ has: page.getByRole('link', { name: 'Owner', exact: true }) });
    expect(await source.locator('dd code').innerText()).toBe('*');
    expect(await source.innerText()).toContain('Through a pattern');
    const variant = parent.getByRole('link', { name: 'GET wide /media/clips/raw media.clips/raw.v2~wide', exact: true });
    await variant.focus();
    await page.keyboard.press('Enter');
    const entry = await expectEntry(page, 'media.clips/raw.v2~wide', '/api/v1/media/clips/raw', 'GET');
    expect(await variant.evaluate(el => document.activeElement === el)).toBe(true);
    expect(await parent.locator('[aria-current="page"]').count()).toBe(1);
    expect(await variant.getAttribute('aria-current')).toBe('page');
    expect(await entry.locator('.access-map__entry-title strong').innerText()).toBe('wide');
    expect(await entry.getByRole('heading', { name: 'Read media items' }).count()).toBe(1);
    expect(await entry.locator('.access-map__sources > div').filter({ has: page.getByRole('link', { name: 'Owner', exact: true }) })
      .locator('dd code').innerText()).toBe('*');
    expect(await entry.innerText()).toContain('In this role');
    expect(await entry.innerText()).toContain('media.items.read');
    expect(await role.inputValue()).toBe('role:owner');
    await entry.getByRole('button', { name: 'Who has it, warnings and changes' }).click();
    await entry.locator('.access__callers').waitFor();
    expect(await entry.getByRole('group', { name: 'People' }).getByRole('listitem').count()).toBe(6);
    const layout = await entry.evaluate(el => {
      const main = el.closest('.ds-chrome__main');
      const box = el.getBoundingClientRect();
      const cramped = [...el.querySelectorAll('h2, h3, code, dt, dd, a, button, li, .access__callers')]
        .filter(node => node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1)
        .map(node => node.textContent);
      const outside = [...el.querySelectorAll('h2, h3, code, dt, dd, a, button, li, .access__callers')]
        .filter(node => {
          const rect = node.getBoundingClientRect();
          return rect.left < box.left - 1 || rect.right > box.right + 1;
        }).map(node => node.textContent);
      return { cramped, outside, horizontal: main.scrollWidth - main.clientWidth };
    });
    expect(layout).toEqual({ cramped: [], outside: [], horizontal: 0 });
    await page.goBack();
    await variant.waitFor();
    expect(await variant.evaluate(el => el === document.activeElement)).toBe(true);
    expect(await entry.count()).toBe(0);
    expect(await row.getAttribute('aria-expanded')).toBe('true');
  } finally { await page.close(); }
}, 60000);

async function expectVisibleKeyboardFocus(control) {
  const bounds = await control.evaluate(el => {
    const box = el.getBoundingClientRect();
    const main = el.closest('.ds-chrome__main').getBoundingClientRect();
    const edge = Math.max(...['.access-bar', '.access-map__mode', '.access-map__heading', '.access-map__controls']
      .map(selector => document.querySelector(selector))
      .filter(node => node && getComputedStyle(node).position === 'sticky')
      .map(node => node.getBoundingClientRect().bottom));
    return { focused: document.activeElement === el, visible: el.matches(':focus-visible'),
      above: edge - box.top, below: box.bottom - Math.min(innerHeight, main.bottom),
      hit: el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) };
  });
  expect(bounds, JSON.stringify(bounds)).toMatchObject({ focused: true, visible: true, hit: true });
  expect(bounds.above).toBeLessThanOrEqual(1);
  expect(bounds.below).toBeLessThanOrEqual(1);
}

async function expectPhoneOutline(link) {
  await expectVisibleKeyboardFocus(link);
  const outline = await link.evaluate(el => {
    const style = getComputedStyle(el);
    const extent = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const box = el.getBoundingClientRect();
    const main = el.closest('.ds-chrome__main').getBoundingClientRect();
    return {
      style: style.outlineStyle, width: parseFloat(style.outlineWidth),
      left: box.left - extent - main.left, right: main.right - box.right - extent,
      top: box.top - extent - main.top, bottom: main.bottom - box.bottom - extent,
    };
  });
  expect(outline.style).toBe('solid');
  expect(outline.width).toBeGreaterThanOrEqual(2);
  for (const edge of ['left', 'right', 'top', 'bottom']) {
    expect.soft(outline[edge], edge).toBeGreaterThanOrEqual(0);
  }
}

it.each([320, 390])('Actions phone outline stays inside the pane on an NFC method at %i px', async width => {
  const page = await openMap('/apis?q=nfc/admin', width, 'dark');
  try {
    const methods = page.locator('.access-map__api').getByRole('link');
    await methods.first().focus();
    await page.keyboard.press('ArrowDown');
    await expectPhoneOutline(methods.and(page.locator('[data-focus="tags~read"]')));
  } finally { await page.close(); }
}, 60000);

it.each([320, 390])('Actions phone outline stays inside the pane on both role links at %i px', async width => {
  const page = await open('/roles', width, false, 'light', true, true);
  try {
    const table = page.getByRole('table');
    const name = table.getByRole('link', { name: 'Helper', exact: true });
    const edit = table.getByRole('link', { name: 'Edit Helper', exact: true });
    await name.focus();
    await page.keyboard.press('Tab');
    await expectPhoneOutline(edit);
    await page.keyboard.press('Shift+Tab');
    await expectPhoneOutline(name);
  } finally { await page.close(); }
}, 60000);

it.each([1440, 390])('Actions restores frame focus when Open pages changes the Permissions address at %i px', async width => {
  const page = await openCatalog('/permissions', width);
  try {
    const shortcut = page.getByRole('navigation', { name: 'Groups', exact: true }).getByRole('button', { name: /^Open pages/ });
    await shortcut.focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => location.pathname === '/admin/access/actions' && new URLSearchParams(location.search).get('mode') === 'pages');
    await shortcut.waitFor({ state: 'detached' });
    const content = page.locator('.admin-content');
    await page.waitForFunction(() => document.activeElement === document.querySelector('.admin-content'));
    expect(await content.evaluate(el => el === document.activeElement && el.isConnected)).toBe(true);
    if (width === 1440) {
      expect(await page.getByRole('button', { name: 'Pages', exact: true }).getAttribute('aria-pressed')).toBe('true');
    } else {
      expect(await page.getByRole('combobox', { name: 'Show', exact: true }).inputValue()).toBe('pages');
    }
    expect(await page.getByRole('article').count()).toBe(0);
    expect(await page.locator('.access-map__row[aria-current="page"]').count()).toBe(0);
    await page.keyboard.press('Tab');
    const next = content.locator('.access-bar :focus');
    expect(await next.count()).toBe(1);
    expect(await next.evaluate(el => {
      const box = el.getBoundingClientRect();
      const center = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return el.matches(':focus-visible') && el.contains(center);
    })).toBe(true);
  } finally { await page.close(); }
}, 60000);

it.each([1440, 390])('Actions moves from Open pages into Groups by keyboard at %i px', async width => {
  // A filter change on Actions keeps the pathname. Starting from a legacy
  // alias also triggers the Admin frame's focus reset for a page change.
  const page = await openCatalog('/actions', width);
  try {
    const groups = page.getByRole('navigation', { name: 'Groups', exact: true });
    const shortcut = groups.getByRole('button', { name: /^Open pages/ });
    const original = await groups.elementHandle();
    await shortcut.focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => new URLSearchParams(location.search).get('mode') === 'pages');
    await shortcut.waitFor({ state: 'detached' });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    expect(await groups.evaluate((nav, before) => nav === before, original)).toBe(true);
    await page.keyboard.press('Tab');
    const focused = groups.locator('button:focus');
    const active = await page.evaluate(() => ({
      tag: document.activeElement.tagName, className: document.activeElement.className,
      inGroups: Boolean(document.activeElement.closest('nav[aria-label="Groups"]')),
    }));
    expect(await focused.count(), JSON.stringify(active)).toBe(1);
    await expectVisibleKeyboardFocus(focused);
    // If Tab lands on the filter, continue to the first category by keyboard.
    if (await focused.evaluate(el => el.closest('.access-map__filter') !== null)) await page.keyboard.press('Tab');
    const group = groups.locator('button.access-map__group:focus');
    await expectVisibleKeyboardFocus(group);
    const key = await group.getAttribute('data-focus');
    const selected = groups.locator('button[data-focus="' + key + '"]');
    if (await selected.getAttribute('aria-expanded') === 'false') await page.keyboard.press('ArrowRight');
    expect(await selected.getAttribute('aria-expanded')).toBe('true');
    await expectVisibleKeyboardFocus(selected);
    await page.keyboard.press('ArrowRight');
    await expectVisibleKeyboardFocus(page.locator('.access-map__rows .access-map__row').first());
    await page.keyboard.press('ArrowLeft');
    await expectVisibleKeyboardFocus(selected);
  } finally { await page.close(); }
}, 60000);

it.each([1440, 390])('Actions moves by initial and into and out of the open category at %i px', async width => {
  const page = await openCatalog('/apis?q=queue&group=media', width);
  try {
    const groups = page.getByRole('navigation', { name: 'Groups', exact: true });
    const core = groups.getByRole('button', { name: /^Station core/ });
    const shared = groups.getByRole('button', { name: /^Shared services/ });
    const media = groups.getByRole('button', { name: /^Media/ });
    const first = page.getByRole('link', { name: 'GET media.queue.get', exact: true });
    await first.waitFor();
    const url = page.url();
    await core.focus();
    await page.keyboard.press('s');
    await expectVisibleKeyboardFocus(shared);
    await page.keyboard.press('s');
    await expectVisibleKeyboardFocus(core);
    await page.keyboard.press('z');
    await expectVisibleKeyboardFocus(core);
    await page.keyboard.press('m');
    await expectVisibleKeyboardFocus(media);
    await page.keyboard.press('ArrowRight');
    await expectVisibleKeyboardFocus(first);
    if (width === 1440) {
      const methods = page.getByRole('region', { name: 'Media', exact: true }).locator('.access-map__pair > a');
      expect(await methods.count()).toBe(7);
      await page.keyboard.press('End');
      await expectVisibleKeyboardFocus(methods.last());
      await page.keyboard.press('ArrowUp');
      await expectVisibleKeyboardFocus(methods.nth(5));
    }
    await page.keyboard.press('ArrowLeft');
    await expectVisibleKeyboardFocus(media);
    expect(await media.getAttribute('aria-expanded')).toBe('true');
    expect(await page.getByRole('article').count()).toBe(0);
    expect(page.url()).toBe(url);
  } finally { await page.close(); }
}, 60000);

it('restores the unfiltered API group and its exact method on Back after resizing to a phone', async () => {
  const page = await openCatalog('/apis', 900);
  try {
    const group = page.locator('button[data-focus="services"]');
    const list = page.getByRole('region', { name: 'Shared services', exact: true });
    const get = list.getByRole('link', { name: 'GET iam.queue.get', exact: true });
    await get.waitFor();
    expect(await group.getAttribute('aria-expanded')).toBe('true');
    expect(await list.locator('.access-map__pair > a').count()).toBe(84);
    await get.focus();
    await page.keyboard.press('Enter');
    const entry = await expectEntry(page, 'iam.queue.get', '/api/v1/iam/queue', 'GET');
    expect(await get.getAttribute('aria-current')).toBe('page');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('navigation', { name: 'Groups' }).waitFor({ state: 'detached' });
    await expectEntry(page, 'iam.queue.get', '/api/v1/iam/queue', 'GET');
    await expectVisibleKeyboardFocus(entry.getByRole('link', { name: 'Back to the list', exact: true }));
    await page.goBack();
    await page.waitForURL('**/admin/access/apis');
    await group.waitFor();
    expect(await entry.count()).toBe(0);
    expect(await group.getAttribute('aria-expanded')).toBe('true');
    expect(await list.locator('.access-map__pair > a').count()).toBe(84);
    expect(await get.getAttribute('aria-current')).toBeNull();
    await expectVisibleKeyboardFocus(get);
    expect(await page.getByRole('searchbox', { name: /Find an action/ }).inputValue()).toBe('');
    await group.tap();
    expect(await group.getAttribute('aria-expanded')).toBe('false');
    expect(await get.count()).toBe(0);
  } finally { await page.close(); }
}, 60000);

it('keeps visible keyboard focus and the exact API through a desktop to phone resize and Back', async () => {
  const page = await openCatalog('/apis?q=media.queue', 900);
  try {
    const first = page.getByRole('link', { name: 'GET media.queue.get', exact: true });
    const second = page.getByRole('link', { name: 'POST media.queue.post', exact: true });
    const path = '/api/v1/media/queue';
    await first.focus();
    await page.keyboard.press('Enter');
    await expectEntry(page, 'media.queue.get', path, 'GET');
    await page.keyboard.press('Tab');
    expect(await second.evaluate(el => document.activeElement === el)).toBe(true);
    await page.keyboard.press('Enter');
    const entry = await expectEntry(page, 'media.queue.post', path, 'POST');
    expect(await second.getAttribute('aria-current')).toBe('page');
    expect(await second.evaluate(el => document.activeElement === el)).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('navigation', { name: 'Groups' }).waitFor({ state: 'detached' });
    await expectEntry(page, 'media.queue.post', path, 'POST');
    const back = entry.getByRole('link', { name: 'Back to the list', exact: true });
    await expectVisibleKeyboardFocus(back);
    await page.goBack();
    await expectEntry(page, 'media.queue.get', path, 'GET');
    await expectVisibleKeyboardFocus(back);
    await page.goBack();
    await first.waitFor();
    expect(await entry.count()).toBe(0);
    expect(await page.getByRole('searchbox', { name: /Find an action/ }).inputValue()).toBe('media.queue');
    await expectVisibleKeyboardFocus(first);
    const search = page.getByRole('searchbox', { name: /Find an action/ });
    await search.focus();
    await page.setViewportSize({ width: 900, height: 844 });
    await page.getByRole('group', { name: 'Show', exact: true }).waitFor();
    expect(await search.evaluate(el => document.activeElement === el)).toBe(true);
    expect(await search.inputValue()).toBe('media.queue');
  } finally { await page.close(); }
}, 60000);

it('keeps a full-width API detail and Back on a phone', async () => {
  const page = await openCatalog('/operation/media.queue.get', 390);
  try {
    const entry = await expectEntry(page, 'media.queue.get', '/api/v1/media/queue', 'GET');
    const map = await page.locator('.access-map').boundingBox();
    const box = await entry.boundingBox();
    expect(box.x).toBeCloseTo(map.x);
    expect(box.width).toBeCloseTo(map.width);
    expect(await page.getByRole('navigation', { name: 'Groups' }).count()).toBe(0);
    const back = entry.getByRole('link', { name: 'Back to the list', exact: true });
    expect((await back.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await back.tap();
    const group = page.locator('button[data-focus="media"]');
    await group.waitFor();
    expect(await group.getAttribute('aria-expanded')).toBe('false');
    await group.tap();
    await page.getByRole('link', { name: 'GET media.queue.get', exact: true }).waitFor();
    expect(await entry.count()).toBe(0);
    expect(await page.locator('.ds-chrome__main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  } finally { await page.close(); }
}, 60000);

async function retryCatalog(page, flag) {
  const retry = page.getByRole('button', { name: 'Retry', exact: true });
  const alert = page.getByRole('alert');
  expect(await retry.count()).toBe(1);
  expect(await alert.count()).toBe(1);
  expect(await alert.innerText()).toContain('Unknown. The full list of actions could not be read.');
  expect(await page.locator('.access-map__group, .access-map__row, .access-map__api').count()).toBe(0);
  const target = await retry.boundingBox();
  expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
  // A 503 is transient. The shared reader makes the initial request and
  // two scheduled transport attempts before exposing one explicit Retry.
  expect(await page.evaluate(() => window.apiAttempts)).toBe(3);
  await page.evaluate(name => { window[name] = false; }, flag);
  if (flag === 'failList') await retry.tap();
  else await retry.click();
  await page.locator('button[data-focus="core"]').waitFor();
  expect(await retry.count()).toBe(0);
  expect(await alert.count()).toBe(0);
  expect(await page.evaluate(() => window.apiAttempts)).toBe(4);
}

it.each([390, 1440])('offers one usable Retry at %i px when the API list failed and restores the tree', async width => {
  const page = await openCatalog('/apis', width, false, 'failList');
  try {
    await retryCatalog(page, 'failList');
    const core = page.locator('button[data-focus="core"]');
    expect(await core.innerText()).toContain('Station core');
    expect(await core.innerText()).toContain('87');
    if (width === 390) {
      expect(await core.getAttribute('aria-expanded')).toBe('false');
      await core.tap();
    } else {
      await core.click();
    }
    expect(await core.getAttribute('aria-expanded')).toBe('true');
    const ping = page.getByRole('link', { name: 'GET /ping status.ping', exact: true });
    await ping.waitFor();
    expect(await ping.evaluate(el => el.closest('.access-map__pair').innerText)).toContain('Open to anyone');
  } finally { await page.close(); }
}, 60000);

it.each([390, 1440])('keeps a standalone request inside its service at %i px', async width => {
  const page = await openCatalog('/apis', width);
  try {
    const core = page.locator('button[data-focus="core"]');
    await core.click();
    const section = page.getByRole('region', { name: 'Station core', exact: true });
    const hardware = section.locator('section').filter({ has: page.getByRole('heading', { name: /^Hardware/ }) });
    const branch = hardware.locator('code').filter({ hasText: /^\/hardware\/sessions$/ });
    const ping = hardware.getByRole('link', { name: 'GET /ping status.ping', exact: true });
    await ping.waitFor();
    expect(await hardware.getByRole('link').count()).toBe(85);
    expect(await hardware.getByRole('link', { name: 'GET hardware.sessions.get', exact: true }).count()).toBe(1);
    expect(await ping.locator('code').innerText()).toBe('/ping');
    expect(await ping.evaluate(el => el.closest('.access-map__pair').innerText)).toContain('Open to anyone');
    const left = await branch.evaluate(el => {
      const text = document.createRange();
      text.selectNodeContents(el);
      return text.getBoundingClientRect().toJSON();
    });
    const right = await ping.locator('.access-map__method').boundingBox();
    expect(Math.abs(left.x - right.x)).toBeLessThan(1);
    await ping.tap();
    await expectEntry(page, 'status.ping', '/api/v1/ping', 'GET');
  } finally { await page.close(); }
}, 60000);

it('keeps the time window close to the issue it qualifies', async () => {
  const page = await open('', 390);
  try {
    const note = page.locator('.access-over__rows .access-over__note').first();
    const gap = await note.evaluate(el => {
      const label = document.createRange();
      label.selectNodeContents(el.parentElement.querySelector('a'));
      return el.getBoundingClientRect().top - label.getBoundingClientRect().bottom;
    });
    expect(gap).toBeLessThanOrEqual(6);
  } finally { await page.close(); }
}, 60000);

it('restores Permissions on browser Back when the three role answers arrive immediately', async () => {
  const page = await openCatalog('/permissions', 1440, false, 'realHistory');
  try {
    const core = page.locator('button[data-focus="core"]');
    expect(await core.getAttribute('aria-expanded')).toBe('true');
    const tree = page.getByRole('region', { name: 'Station core', exact: true });
    const row = tree.locator('button[data-focus="hardware.sessions.read"]');
    await row.waitFor();
    expect(await row.innerText()).toContain('Owner, Administrator, Member');
    expect(await tree.locator('button.access-map__row').count()).toBe(24);
    await row.focus();
    await page.getByRole('link', { name: 'People', exact: true }).click();
    await page.waitForURL('**/admin/access/people');
    await page.getByRole('table').waitFor();
    await page.goBack();
    await page.waitForURL('**/admin/access/permissions');
    await row.waitFor();
    expect(await core.count()).toBe(1);
    expect(await core.getAttribute('aria-expanded')).toBe('true');
    expect(await row.innerText()).toContain('Owner, Administrator, Member');
    expect(await tree.locator('button.access-map__row').count()).toBe(24);
    expect(await row.evaluate(el => document.activeElement === el)).toBe(true);
  } finally { await page.close(); }
}, 60000);

it('offers a full-size Retry for a failed group and recovers its rows', async () => {
  const page = await openCatalog('/apis?show=open&at=core', 1440, false, 'failGroup');
  try {
    await retryCatalog(page, 'failGroup');
    const ping = page.getByRole('link', { name: 'GET /ping status.ping', exact: true });
    await ping.waitFor();
    expect(await page.getByRole('combobox', { name: 'Rules' }).inputValue()).toBe('open');
    expect(await page.locator('button[data-focus="core"]').getAttribute('aria-expanded')).toBe('true');
    expect(await page.locator('.access-map__api a').count()).toBe(1);
    expect(await ping.evaluate(el => el.closest('.access-map__pair').innerText)).toContain('Open to anyone');
    expect(new URL(page.url()).searchParams.get('at')).toBe('core');
  } finally { await page.close(); }
}, 60000);

it.each([[1440, 'light'], [1200, 'dark'], [900, 'light']])('aligns the Actions map at %i px in %s', async (width, scheme) => {
  const page = await open('/actions', width, false, scheme);
  try {
    const geometry = await page.evaluate(() => {
      const all = selector => [...document.querySelectorAll(selector)];
      const one = selector => document.querySelector(selector);
      const box = el => el.getBoundingClientRect();
      const style = el => getComputedStyle(el);
      const align = values => Math.max(...values) - Math.min(...values);
      const groups = all('.access-map__group');
      const rows = all('.access-map__row').filter(el => el.matches('button'));
      const columns = all('.access-map__columns span');
      const active = one('.access-map__group[aria-expanded=true]');
      const normal = one('.access-map__group[aria-expanded=false]');
      const search = one('.access-map__search input');
      const searchIcon = one('.access-map__search svg');
      const picker = one('.access-map__controls select');
      const caret = picker.parentElement.querySelector('svg');
      const buttons = all('.access-map__modes button');
      const leftText = el => box(el).left + parseFloat(style(el).paddingLeft);
      return {
        scheme: document.documentElement.dataset.mantineColorScheme,
        groups: groups.length, rows: rows.length,
        groupWidth: box(active).width, iconDrift: align(groups.map(el => box(el.querySelector('svg')).left)),
        labelDrift: align(groups.map(el => box(el.querySelector('span')).left)),
        countDrift: align(groups.map(el => box(el.querySelector('span:last-of-type')).right)),
        selected: style(active).backgroundColor !== style(normal).backgroundColor && style(active).color !== style(normal).color,
        accent: parseFloat(style(active).borderLeftWidth),
        rowDrift: align([leftText(columns[0]), ...rows.map(el => leftText(el.querySelector('.access-map__name')))]),
        ruleDrift: align([leftText(columns[1]), ...rows.map(el => leftText(el.querySelector('.access-map__rule')))]),
        rowSeparators: rows.every(el => parseFloat(style(el).borderBottomWidth) >= 1),
        rowColor: style(rows[0]).color === style(one('.access-map__heading h1')).color,
        rowWidth: Math.min(...rows.map(el => box(el).width / box(el.closest('section')).width)),
        searchRoom: leftText(search) - box(searchIcon).right,
        pickerRoom: caret && box(caret).left - (box(picker).right - parseFloat(style(picker).paddingRight)),
        caret: caret && box(caret).width,
        segments: buttons.every(el => parseFloat(style(el).borderTopWidth) >= 1),
        controlHeight: Math.min(...[...buttons, picker, search, ...groups, ...rows].map(el => box(el).height)),
        width: document.documentElement.scrollWidth - innerWidth,
      };
    });
    expect(geometry.scheme).toBe(scheme);
    expect(geometry.groups).toBeGreaterThan(2);
    expect(geometry.rows).toBeGreaterThan(2);
    expect(geometry.groupWidth).toBeCloseTo(224);
    for (const drift of ['iconDrift', 'labelDrift', 'countDrift', 'rowDrift', 'ruleDrift']) {
      expect(geometry[drift], drift).toBeLessThan(1);
    }
    expect(geometry.selected).toBe(true);
    expect(geometry.accent).toBeGreaterThanOrEqual(2);
    expect(geometry.rowSeparators).toBe(true);
    expect(geometry.rowColor).toBe(true);
    expect(geometry.rowWidth).toBeGreaterThanOrEqual(0.98);
    expect(geometry.searchRoom).toBeGreaterThanOrEqual(5);
    expect(geometry.caret).toBeGreaterThanOrEqual(10);
    expect(geometry.pickerRoom).toBeGreaterThanOrEqual(3);
    expect(geometry.segments).toBe(true);
    expect(geometry.controlHeight).toBeGreaterThanOrEqual(44);
    expect(geometry.width).toBeLessThanOrEqual(0);
  } finally { await page.close(); }
}, 60000);

it.each([320, 390])('keeps the folded and expanded Actions map tappable at %i px', async width => {
  const page = await open('/actions', width, [['mentor', 'mentor-for-the-older-ones']], 'dark');
  try {
    const group = page.locator('.access-map__group[data-focus=services]');
    expect(await group.getAttribute('aria-expanded')).toBe('false');
    await group.tap();
    await page.locator('.access-map__row[data-focus="nfc.tags.map"]').tap();
    const { count, ...found } = await page.evaluate(tapAreas, { include: '.access-map :is(button,select,input,a)' });
    expect(count).toBeGreaterThan(10);
    expect(found).toEqual({ small: [], meeting: [], missed: [], sideways: [] });
  } finally { await page.close(); }
}, 60000);

const longName = 'Keeper of the garden and shed';
const openMap = (at, width, scheme, names) => open(at, width, names, scheme, true);

// Measure the active element and the actual scroll container in the same frame.
const positionOf = target => target.evaluate(el => {
  const main = el.closest('.ds-chrome__main');
  const box = el.getBoundingClientRect();
  return { x: box.x, y: box.y, width: box.width, height: box.height, scroll: main.scrollTop,
    offset: box.top - main.getBoundingClientRect().top, focused: document.activeElement === el };
});

async function expectPosition(target, before) {
  await target.page().evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const after = await positionOf(target);
  expect.soft(after.focused).toBe(true);
  expect.soft(after.scroll).toBeCloseTo(before.scroll);
  expect.soft(after.offset).toBeCloseTo(before.offset);
}

it.each([[390, 'dark'], [320, 'light']])('Actions layout keeps the title clear of Warn when opening an action at %i px in %s', async (width, scheme) => {
  const page = await openMap('/actions', width, scheme, [['mentor', 'mentor-for-the-older-ones']]);
  try {
    await page.setViewportSize({ width, height: 840 });
    const group = page.locator('.access-map__group[data-focus=services]');
    const row = page.locator('.access-map__row[data-focus="nfc.tags.map"]');
    const main = page.locator('.ds-chrome__main');
    await group.tap();
    await row.waitFor();
    // Scroll just far enough for the warning to meet the first line of the title.
    await page.mouse.move(width / 2, 550);
    await page.mouse.wheel(0, 65);
    await page.waitForFunction(() => document.querySelector('.ds-chrome__main').scrollTop > 0);
    // Playwright walks a partially visible target into view before dispatching a tap.
    await row.scrollIntoViewIfNeeded();
    const before = await positionOf(row);
    await page.touchscreen.tap(before.x + before.width / 2, before.y + before.height / 2);
    await page.locator('.access-map__row[aria-expanded=true]').waitFor();
    await expectPosition(row, before);
    const bounds = await main.evaluate(el => {
      const box = selector => el.querySelector(selector).getBoundingClientRect();
      const warn = box('.access-map__mode[data-mode=warn]');
      const title = box('.access-map__heading h1');
      const action = el.querySelector('.access-map__row[aria-expanded=true]');
      return { scroll: el.scrollTop, bar: box('.access-bar').bottom, warn: warn.top,
        gap: title.top - warn.bottom, action: action.getBoundingClientRect().top,
        focused: document.activeElement === action };
    });
    expect.soft(bounds.gap).toBeGreaterThanOrEqual(0);
    expect.soft(Math.abs(bounds.warn - bounds.bar)).toBeLessThanOrEqual(1);
    expect.soft(bounds.scroll).toBeGreaterThan(0);
    expect.soft(Math.abs(bounds.action - before.y)).toBeLessThan(1);
    expect.soft(bounds.focused).toBe(true);
    await page.goBack();
    await row.and(page.locator('[aria-expanded=false]')).waitFor();
    expect(await row.evaluate(el => document.activeElement === el)).toBe(true);
    await expectPosition(row, before);
    await page.goForward();
    await page.locator('.access-map__row[aria-expanded=true]').waitFor();
    expect(await row.evaluate(el => document.activeElement === el)).toBe(true);
    expect(await main.evaluate(el => el.scrollTop)).toBeCloseTo(bounds.scroll);
    await expectPosition(row, before);
    await page.keyboard.press('/');
    const search = page.getByRole('searchbox', { name: 'Find an action, API or page' });
    expect(await search.evaluate(el => document.activeElement === el)).toBe(true);
    const clear = await search.evaluate(el => el.getBoundingClientRect().top
      - document.querySelector('.access-map__heading').getBoundingClientRect().bottom);
    expect(clear).toBeGreaterThanOrEqual(0);
    const picker = page.getByRole('combobox', { name: 'Looking at' });
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    expect(await picker.evaluate(el => el === document.activeElement)).toBe(true);
    expect(await picker.evaluate(el => el.getBoundingClientRect().top
      - document.querySelector('.access-map__heading').getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(0);
    await row.focus();
    await page.keyboard.press('Home');
    const first = page.locator('.access-map__group').first();
    expect(await first.evaluate(el => el === document.activeElement)).toBe(true);
    expect(await first.evaluate(el => el.getBoundingClientRect().top
      - document.querySelector('.access-map__mode').getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(0);
  } finally { await page.close(); }
}, 60000);

it.each([320, 390])('Actions keeps the filtered group and its tapped row in place on Back at %i px', async width => {
  const page = await openMap('/permissions?q=nfc.tags', width, 'dark');
  try {
    await page.setViewportSize({ width, height: 540 });
    const row = page.locator('.access-map__row[data-focus="nfc.tags.map"]');
    await row.scrollIntoViewIfNeeded();
    const before = await positionOf(row);
    expect(before.scroll).toBeGreaterThan(0);
    await page.touchscreen.tap(before.x + before.width / 2, before.y + before.height / 2);
    await row.and(page.locator('[aria-expanded=true]')).waitFor();
    await expectPosition(row, before);
    await page.goBack();
    await row.and(page.locator('[aria-expanded=false]')).waitFor();
    await expectPosition(row, before);
    expect(await page.getByRole('searchbox', { name: /Find an action/ }).inputValue()).toBe('nfc.tags');
    expect(await page.locator('.access-map__group[data-focus=services]').getAttribute('aria-expanded')).toBe('true');
  } finally { await page.close(); }
}, 60000);

const phones = [[320, 'light'], [320, 'dark'], [390, 'light'], [390, 'dark']];

async function expectSearchVisible(search) {
  expect(await search.evaluate(el => el === document.activeElement)).toBe(true);
  const bounds = await search.evaluate(el => {
    const heading = document.querySelector('.access-map__heading');
    const strip = getComputedStyle(heading).position === 'sticky' ? heading : document.querySelector('.access-map__mode');
    const edge = strip.getBoundingClientRect().bottom;
    const label = el.labels[0].getBoundingClientRect();
    const field = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const main = el.closest('.ds-chrome__main').getBoundingClientRect();
    return { label: label.top - edge, border: field.top - edge,
      outline: field.top - ring - edge, below: main.bottom - field.bottom - ring,
      left: field.left - ring - main.left, right: main.right - field.right - ring,
      visible: el.matches(':focus-visible'), ring: style.outlineStyle };
  });
  expect.soft(bounds.visible).toBe(true);
  expect.soft(bounds.ring).toBe('solid');
  for (const edge of ['label', 'border', 'outline', 'below', 'left', 'right']) {
    expect.soft(bounds[edge], edge).toBeGreaterThanOrEqual(0);
  }
}

it.each([[320, 'dark', 'sticky'], [1440, 'light', 'static']])(
  'Actions restores the typed search on native Back from People at %i px in %s with a %s heading',
  async (width, scheme, position) => {
    const page = await openMap('/actions', width, scheme);
    try {
      await page.setViewportSize({ width, height: 540 });
      const search = page.getByRole('searchbox', { name: /Find an action/ });
      const row = page.locator('.access-map__row[data-focus="nfc.tags.map"]');
      await search.pressSequentially('nfc.tags');
      await row.waitFor();
      await row.focus();
      await page.keyboard.press('/');
      await expectSearchVisible(search);
      const heading = page.locator('.access-map__heading');
      expect(await heading.evaluate(el => getComputedStyle(el).position)).toBe(position);
      const before = await positionOf(search);
      await page.mouse.move(width / 2, 450);
      await page.mouse.wheel(0, 140);
      await page.waitForFunction(top => document.querySelector('.ds-chrome__main').scrollTop > top, before.scroll);
      const scrolled = await positionOf(search);
      expect(scrolled.scroll).toBeGreaterThan(before.scroll);
      expect(scrolled.focused).toBe(true);
      // The narrow Access bar uses a native page picker in place of its links.
      if (position === 'sticky') {
        await page.getByRole('combobox', { name: 'Access page' }).press('p');
      } else {
        const people = page.getByRole('navigation', { name: 'Access' }).getByRole('link', { name: 'People', exact: true });
        await people.press('Enter');
      }
      await page.locator('.access-index--person').waitFor();
      await page.goBack();
      await row.waitFor();
      expect(await search.inputValue()).toBe('nfc.tags');
      await expectSearchVisible(search);
      expect(await row.getAttribute('aria-expanded')).toBe('false');
      await row.focus();
      await page.keyboard.press('Home');
      expect(await page.locator('.access-map__group').first().evaluate(el => el === document.activeElement)).toBe(true);
    } finally { await page.close(); }
  }, 60000,
);

async function expectFilterFit(select) {
  const { name, room, size, inset, hit } = await select.evaluate(el => {
    const style = getComputedStyle(el);
    const ruler = document.createElement('canvas').getContext('2d');
    ruler.font = style.font;
    const text = el.selectedOptions[0].textContent;
    const field = el.getBoundingClientRect();
    const caret = el.parentElement.querySelector('svg').getBoundingClientRect();
    return {
      name: `${el.labels[0].textContent} (${text})`,
      room: el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - ruler.measureText(text).width,
      size: Math.min(caret.width, caret.height),
      inset: Math.min(caret.left - field.left, field.right - caret.right, caret.top - field.top, field.bottom - caret.bottom),
      hit: document.elementFromPoint(caret.left + caret.width / 2, caret.top + caret.height / 2) === el,
    };
  });
  expect.soft(room, name).toBeGreaterThanOrEqual(0);
  expect.soft(size, `${name} caret size`).toBeGreaterThanOrEqual(10);
  expect.soft(inset, `${name} caret inside select`).toBeGreaterThan(0);
  expect.soft(hit, `${name} caret targets select`).toBe(true);
}

async function expectFilterRow(...fields) {
  const boxes = await Promise.all(fields.map(field => field.boundingBox()));
  for (const [index, box] of boxes.entries()) {
    expect.soft(Math.min(box.height, box.width)).toBeGreaterThanOrEqual(44);
    if (!index) continue;
    const previous = boxes[index - 1];
    expect.soft(box.y + box.height).toBeCloseTo(previous.y + previous.height);
    const gap = box.x - previous.x - previous.width;
    expect.soft(gap).toBeGreaterThanOrEqual(0);
    expect.soft(gap).toBeLessThanOrEqual(32);
  }
  return boxes;
}

it('Actions filter layout puts the All roles picker beside role search at 900 px', async () => {
  const page = await openMap('/roles', 900, 'light');
  try {
    await page.getByRole('table').waitFor();
    const picker = page.getByRole('combobox', { name: 'Looking at' });
    const search = page.getByRole('button', { name: 'Filter roles', exact: true });
    expect(await picker.locator('option:checked').textContent()).toBe('All roles');
    await expectFilterRow(picker, search);
    await search.tap();
    const field = page.getByRole('searchbox', { name: 'Filter roles' });
    expect(await field.evaluate(el => el === document.activeElement)).toBe(true);
    await expectFilterRow(picker, field);
  } finally { await page.close(); }
}, 60000);

it.each([900, 1440])('Actions filter layout groups API choices and gives Rules room at %i px', async width => {
  const page = await openMap('/apis?q=nfc/admin', width, 'dark');
  try {
    const type = page.getByRole('combobox', { name: 'Type of API' });
    const rules = page.getByRole('combobox', { name: 'Rules', exact: true });
    const clear = page.getByRole('button', { name: 'Clear filters', exact: true });
    const methods = page.locator('.access-map__api .access-map__pair');
    await methods.last().waitFor();
    const [api, rule] = await expectFilterRow(type, rules, clear);
    expect.soft(Math.max(api.width, rule.width)).toBeLessThanOrEqual(260);
    await expectFilterFit(type);
    await expectFilterFit(rules);
    expect(await page.getByRole('navigation', { name: 'Groups' }).isVisible()).toBe(true);
    const heading = await page.locator('.access-map__columns').getByText('Rules', { exact: true }).boundingBox();
    const rows = await methods.evaluateAll(items => items.map(item => {
      const method = item.querySelector('a').getBoundingClientRect();
      const rule = item.querySelector('.access-map__rule').getBoundingClientRect();
      return { left: rule.left, width: rule.width, action: method.width, right: rule.right,
        edge: item.closest('.ds-chrome__main').getBoundingClientRect().right };
    }));
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect.soft(row.left).toBeCloseTo(heading.x);
      expect.soft(row.width).toBeGreaterThan(row.action);
      expect.soft(row.right).toBeLessThanOrEqual(row.edge);
      if (width === 1440) {
        expect.soft(row.action).toBeGreaterThanOrEqual(330);
        expect.soft(row.action).toBeLessThanOrEqual(480);
      }
    }
  } finally { await page.close(); }
}, 60000);

it.each([320, 390])('Actions filter layout keeps the subject, target and single reset usable at %i px', async width => {
  const page = await openMap('/permissions?who=person%3Alee&q=nfc.tags.map', width, 'light', [['Lee', longName]]);
  try {
    const picker = page.getByRole('combobox', { name: 'Looking at' });
    const target = page.getByRole('combobox', { name: 'Target', exact: true });
    const clear = page.getByRole('button', { name: 'Clear filters', exact: true });
    const search = page.getByRole('searchbox', { name: /Find an action/ });
    await page.locator('.access-map__row[data-focus="nfc.tags.map"]').getByText('Depends').waitFor();
    expect(await picker.locator('option:checked').textContent()).toBe(longName);
    await expectFilterFit(picker);
    await target.selectOption({ label: 'Phone A' });
    await expectFilterFit(target);
    await expectFilterRow(target, clear);
    const hit = await page.evaluate(tapAreas, { include: mapTargets });
    expect.soft(hit).toMatchObject({ small: [], meeting: [], missed: [], sideways: [] });
    expect(await page.locator('.ds-chrome__main').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await search.fill('no such action');
    const status = page.getByRole('status').filter({ hasText: 'No matches. Try another name, ID or address.' });
    await status.waitFor();
    expect.soft(await status.evaluate(el => getComputedStyle(el).textAlign)).toBe('center');
    expect(await clear.count()).toBe(1);
    await clear.tap();
    expect(await search.inputValue()).toBe('');
    expect(await picker.inputValue()).toBe('person:lee');
    expect(await status.count()).toBe(0);
  } finally { await page.close(); }
}, 60000);

it('Actions filter layout shows the first NFC action and restores search after a tap at 390 px', async () => {
  const page = await openMap('/permissions?q=nfc.tags', 390, 'dark');
  try {
    await page.setViewportSize({ width: 390, height: 840 });
    const row = page.locator('.access-map__row[data-focus="nfc.tags.map"]');
    await row.waitFor();
    const before = await positionOf(row);
    expect.soft(before.scroll).toBe(0);
    expect.soft(before.y + before.height).toBeLessThanOrEqual(840);
    const expectClear = async () => {
      const gaps = await page.evaluate(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const warn = box('.access-map__mode[data-mode=warn]');
        const title = box('.access-map__heading');
        return [warn.top - box('.access-bar').bottom, title.top - warn.bottom];
      });
      expect.soft(Math.abs(gaps[0])).toBeLessThanOrEqual(1);
      expect.soft(gaps[1]).toBeGreaterThanOrEqual(0);
    };
    await expectClear();
    await row.tap();
    await row.and(page.locator('[aria-expanded=true]')).waitFor();
    await expectClear();
    await page.goBack();
    await row.and(page.locator('[aria-expanded=false]')).waitFor();
    await expectPosition(row, before);
    await page.keyboard.press('/');
    const search = page.getByRole('searchbox', { name: /Find an action/ });
    await expectSearchVisible(search);
    expect(await search.inputValue()).toBe('nfc.tags');
  } finally { await page.close(); }
}, 60000);

it.each(phones)('Actions keeps the selected Pages rule readable with Clear filters at %i px in %s', async (width, scheme) => {
  const page = await openMap('/views', width, scheme);
  try {
    const rules = page.getByRole('combobox', { name: 'Rules', exact: true });
    const clear = page.getByRole('button', { name: 'Clear filters', exact: true });
    await expectFilterFit(rules);
    await rules.selectOption('refused');
    await clear.waitFor();
    expect(await rules.locator('option:checked').textContent()).toBe('Refused for everyone');
    await expectFilterFit(rules);
    const rule = await rules.boundingBox();
    const button = await clear.boundingBox();
    expect.soft(Math.min(rule.height, button.height, rule.width, button.width)).toBeGreaterThanOrEqual(44);
    expect.soft(rule.x + rule.width <= button.x || rule.y + rule.height <= button.y).toBe(true);
    if (width === 390) expect.soft(rule.y + rule.height).toBeCloseTo(button.y + button.height);
    expect(await page.locator('.ds-chrome__main').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await clear.tap();
    expect(await rules.inputValue()).toBe('');
    expect(await clear.count()).toBe(0);
  } finally { await page.close(); }
}, 60000);

it.each(phones)('Actions keeps the NFC search and selected API labels visible while entering the path at %i px in %s', async (width, scheme) => {
  const page = await openMap('/actions', width, scheme);
  try {
    const search = page.getByRole('searchbox', { name: /Find an action/ });
    const show = page.getByRole('combobox', { name: 'Show', exact: true });
    const type = page.getByRole('combobox', { name: 'Type of API' });
    const rules = page.getByRole('combobox', { name: 'Rules', exact: true });
    const row = page.locator('.access-map__row[data-focus="nfc.tags.map"]');
    await page.locator('.access-map__group[data-focus=services]').tap();
    await row.tap();
    await row.and(page.locator('[aria-expanded=true]')).waitFor();
    await page.goBack();
    await row.and(page.locator('[aria-expanded=false]')).waitFor();
    await show.selectOption('pages');
    await search.fill('Tags');
    await page.getByRole('button', { name: /^Tags/ }).waitFor();
    await search.fill('');
    await show.selectOption('apis');
    const address = '/api/v1/device/:deviceId/nfc/admin';
    const variant = page.locator('.access-map__api a[data-focus="tags~map"]');
    await search.fill(address);
    await variant.waitFor();
    await expectSearchVisible(search);
    expect(await search.inputValue()).toBe(address);
    expect(await type.inputValue()).toBe('http');
    expect(await type.locator('option:checked').textContent()).toBe('Over HTTP');
    const first = await show.boundingBox();
    const looking = await page.getByRole('combobox', { name: 'Looking at' }).boundingBox();
    const api = await type.boundingBox();
    const filter = await rules.boundingBox();
    expect.soft(first.y).toBeCloseTo(looking.y);
    expect.soft(first.x + first.width).toBeLessThan(looking.x);
    expect.soft(api.y).toBeCloseTo(filter.y);
    expect.soft(api.x + api.width).toBeLessThan(filter.x);
    await expectFilterFit(type);
    await expectFilterFit(rules);

    await variant.focus();
    await page.keyboard.press('/');
    await expectSearchVisible(search);
    expect(await search.inputValue()).toBe(address);

    // A touch can leave the field focused while the page moves. The next
    // typed character should reveal the field again, without locking scroll.
    await search.tap();
    const before = await positionOf(search);
    await page.mouse.move(width / 2, 500);
    await page.mouse.wheel(0, 140);
    await page.waitForFunction(top => document.querySelector('.ds-chrome__main').scrollTop > top, before.scroll);
    // The tap left the caret in the middle of the address. On a Mac the End key scrolls the page and leaves the caret there.
    await search.evaluate(el => el.setSelectionRange(el.value.length, el.value.length));
    const scrolled = await positionOf(search);
    expect(scrolled.scroll).toBeGreaterThan(before.scroll);
    expect(scrolled.focused).toBe(true);
    await page.keyboard.press('Backspace');
    await page.keyboard.type('n');
    await variant.waitFor();
    expect(await search.inputValue()).toBe(address);
    await expectSearchVisible(search);

    for (const value of ['live', 'command', 'job', 'http']) {
      await type.selectOption(value);
      await expectFilterFit(type);
    }
    for (const value of ['open', 'refused', 'uncovered']) {
      await rules.selectOption(value);
      await expectFilterFit(rules);
    }
    expect(await page.locator('.ds-chrome__main').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  } finally { await page.close(); }
}, 60000);

it.each(phones)('Actions reveals the whole search field after keyboard return at %i px in %s', async (width, scheme) => {
  const page = await openMap('/permissions?permission=nfc.tags.map', width, scheme);
  try {
    const search = page.getByRole('searchbox', { name: /Find an action/ });
    const row = page.locator('.access-map__row[data-focus="nfc.tags.map"]');
    await row.waitFor();
    const returnToSearch = async target => {
      await target.focus();
      await page.mouse.move(width / 2, 500);
      const { distance, scrollTop } = await search.evaluate(el => {
        const main = el.closest('.ds-chrome__main');
        const label = el.labels[0].getBoundingClientRect();
        const heading = document.querySelector('.access-map__heading').getBoundingClientRect();
        const delta = Math.round(label.top - heading.bottom + label.height + 5);
        const scrollTop = Math.max(0, Math.min(main.scrollHeight - main.clientHeight, main.scrollTop + delta));
        return { distance: scrollTop - main.scrollTop, scrollTop };
      });
      // The label may already be covered while the requested wheel is still pending.
      if (distance !== 0) {
        await page.mouse.wheel(0, distance);
        await page.waitForFunction(top => document.querySelector('.ds-chrome__main').scrollTop === top, scrollTop);
      }
      await page.waitForFunction(() => {
        const label = document.querySelector('.access-map__search label').getBoundingClientRect();
        return label.top < document.querySelector('.access-map__heading').getBoundingClientRect().bottom;
      });
      await page.keyboard.press('/');
      await expectSearchVisible(search);
    };
    await returnToSearch(row);
    await page.getByRole('combobox', { name: 'Looking at' }).selectOption('person:lee');
    await row.getByText('Depends').waitFor();
    await returnToSearch(row);
    await page.getByRole('combobox', { name: 'Show', exact: true }).selectOption('apis');
    await search.fill('nfc/admin');
    const api = page.locator('.access-map__api a[data-focus="tags~map"]');
    await api.waitFor();
    await returnToSearch(api);
    // Revealing the focused field must still allow a deliberate scroll away.
    const before = await positionOf(search);
    await page.mouse.wheel(0, 140);
    await page.waitForFunction(top => document.querySelector('.ds-chrome__main').scrollTop > top, before.scroll);
    const after = await positionOf(search);
    expect(after.scroll).toBeGreaterThan(before.scroll);
    expect(after.focused).toBe(true);
    expect(await search.inputValue()).toBe('nfc/admin');
    expect(await page.getByRole('combobox', { name: 'Looking at' }).inputValue()).toBe('person:lee');
  } finally { await page.close(); }
}, 60000);

it.each(phones)('Actions keeps Administrator on one line and wraps a long custom name at %i px in %s', async (width, scheme) => {
  const custom = 'Wochenendbetreuung'.repeat(6);
  const page = await open('/permissions?at=services&permission=nfc.tags.map', width, [['Tutor', custom]], scheme, true, true);
  try {
    const sources = page.locator('.access-map__sources');
    const admin = sources.getByRole('link', { name: 'Administrator', exact: true });
    const role = sources.getByRole('link', { name: custom, exact: true });
    await admin.waitFor();
    await role.waitFor();
    const lines = link => link.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const source = el.closest('dl').getBoundingClientRect();
      const boxes = [...range.getClientRects()];
      return { count: boxes.length, inside: boxes.every(box => box.left >= source.left && box.right <= source.right),
        overflow: el.scrollWidth - el.clientWidth, clear: el.getBoundingClientRect().right <= el.parentElement.nextElementSibling.getBoundingClientRect().left };
    });
    expect.soft(await lines(admin)).toEqual({ count: 1, inside: true, overflow: 0, clear: true });
    const wrapped = await lines(role);
    expect.soft(wrapped.count).toBeGreaterThan(1);
    expect.soft(wrapped.inside).toBe(true);
    expect.soft(wrapped.overflow).toBe(0);
    expect.soft(wrapped.clear).toBe(true);
    expect(await page.locator('.ds-chrome__main').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  } finally { await page.close(); }
}, 60000);

it.each([320, 390])('Actions explains role counts beside the groups and the table at %i px', async width => {
  const page = await open('/actions', width, false, 'dark', true, true);
  try {
    const groups = page.getByRole('navigation', { name: 'Groups', exact: true });
    const group = groups.getByRole('button', { name: /^Shared services/ });
    await group.waitFor();
    const summary = groups.getByText('Role counts include separate grants.', { exact: true });
    expect.soft(await summary.count()).toBe(1);
    expect(await group.innerText()).toContain('Administrator 1 of 3');
    await page.getByRole('link', { name: 'All roles', exact: true }).tap();
    const table = page.getByRole('table');
    await table.waitFor();
    const note = page.getByText('The Actions column counts what the role definition gives.', { exact: true });
    expect.soft(await note.count()).toBe(1);
    const box = await table.evaluate(el => {
      const main = el.closest('.ds-chrome__main');
      const text = el.parentElement.querySelector('.access-map__note');
      return { gap: text && el.getBoundingClientRect().top - text.getBoundingClientRect().bottom,
        overflow: main.scrollWidth - main.clientWidth };
    });
    expect.soft(box.gap).toBeGreaterThanOrEqual(0);
    expect.soft(box.gap).toBeLessThanOrEqual(24);
    expect.soft(box.overflow).toBe(0);
  } finally { await page.close(); }
}, 60000);

it.each([320, 1440])('Actions restores the exact Edit link on keyboard Back for two roles at %i px', async width => {
  const prefix = 'WeekendHelper'.repeat(8);
  const names = [prefix + ' Reader', prefix + ' Older reader'];
  const page = await open('/roles?q=reader', width, [['Reader', names[0]], ['Older reader', names[1]]], 'dark', true, true);
  try {
    if (width === 320) await page.setViewportSize({ width, height: 540 });
    const table = page.getByRole('table');
    const name = value => table.getByRole('link', { name: value, exact: true });
    await name(names[0]).waitFor();
    await name(names[0]).focus();
    await page.keyboard.press('ArrowDown');
    expect(await name(names[1]).evaluate(el => document.activeElement === el)).toBe(true);
    await page.keyboard.press('ArrowUp');
    expect(await name(names[0]).evaluate(el => document.activeElement === el)).toBe(true);
    for (const value of names) {
      const edit = name('Edit ' + value);
      await page.keyboard.press('Tab');
      const before = await positionOf(edit);
      expect(before.focused).toBe(true);
      await page.keyboard.press('Enter');
      const field = page.getByRole('textbox', { name: 'Name' });
      await field.waitFor();
      expect(await field.inputValue()).toBe(value);
      await page.goBack();
      await edit.waitFor();
      await expectPosition(edit, before);
      expect(await page.getByRole('searchbox', { name: 'Filter roles' }).inputValue()).toBe('reader');
      await page.keyboard.press('Shift+Tab');
      expect.soft(await name(value).evaluate(el => document.activeElement === el)).toBe(true);
      await page.keyboard.press('ArrowDown');
    }
  } finally { await page.close(); }
}, 60000);

it('Actions fits a read-only built-in role at 320 px', async () => {
  const page = await open('/role/admin?edit=1', 320, false, 'light', true, true);
  try {
    const head = page.locator('.access__head');
    await head.getByText('Administrator', { exact: true }).waitFor();
    await page.getByText(/Built in. Nothing is stored/).waitFor();
    expect(await page.getByRole('textbox', { name: 'Name' }).count()).toBe(0);
    expect(await head.getByRole('button', { name: 'Edit' }).count()).toBe(0);
    const layout = await head.evaluate(el => {
      const main = el.closest('.ds-chrome__main');
      const fields = [...main.querySelectorAll('.access__head, .access-through__row, .access-through__value, .access__name')];
      return { overflow: fields.filter(node => node.scrollWidth > node.clientWidth + 1 && node.clientWidth).map(node => node.textContent),
        scroll: main.scrollWidth - main.clientWidth, width: document.documentElement.scrollWidth - innerWidth };
    });
    expect(layout).toEqual({ overflow: [], scroll: 0, width: 0 });
  } finally { await page.close(); }
}, 60000);

// Beside the action list, why a role gives each action waits folded.
const openWhy = page => page.getByText('Why this role gives each action').click();

it.each([1440, 390])('Actions layout reaches the action list of a role without a second list of groups at %i px', async width => {
  const page = await open('/role/tutor', width, false, 'wideRoleTree', true);
  try {
    const fold = page.locator('.access__group--why');
    await fold.waitFor();
    expect(await page.locator('.access-tree--given').isVisible()).toBe(false);
    expect((await fold.locator('summary').boundingBox()).height).toBeGreaterThanOrEqual(44);
    await openWhy(page);
    expect(await page.locator('.access-tree--given').isVisible()).toBe(true);
  } finally { await page.close(); }
}, 60000);

it.each([1440, 320])('Actions layout puts methods of one address on one line unless one has a rule of its own at %i px', async width => {
  const page = await open('/permissions?at=services&permission=nfc.tags.map', width, false, null, true, true);
  try {
    const use = page.locator('.access-map__use').first();
    await use.waitFor();
    // The same address twice, first with nothing more to say, then with a rule under the second method.
    const lines = await use.evaluate(el => {
      const [pair] = el.querySelectorAll('.access-map__pair');
      pair.querySelectorAll('b, :scope > div').forEach(node => node.remove());
      const second = pair.cloneNode(true);
      second.append(document.createElement('div'));
      el.replaceChildren(el.querySelector(':scope > code') ?? document.createElement('code'), pair, second);
      const tops = () => [pair, second].map(node => Math.round(node.querySelector('a').getBoundingClientRect().top));
      const quiet = tops();
      second.lastChild.textContent = 'Also needs something';
      return { quiet, ruled: tops() };
    });
    expect(lines.quiet[1]).toBe(lines.quiet[0]);
    expect(lines.ruled[1]).toBeGreaterThan(lines.ruled[0]);
    const hit = await page.evaluate(tapAreas, { include: '.access-map__pair > a' });
    expect([hit.small, hit.meeting, hit.missed, hit.sideways]).toEqual([[], [], [], []]);
  } finally { await page.close(); }
}, 60000);

it('Actions layout keeps the role filter beside its controls with many services at 900 px', async () => {
  const page = await open('/role/tutor', 900, false, 'wideRoleTree', true);
  try {
    for (const picker of [false, true]) {
      if (picker) await page.getByRole('button', { name: 'Edit', exact: true }).click();
      if (!picker) await openWhy(page);
      const tree = page.locator(picker ? '.access-tree--pick' : '.access-tree--given');
      const filter = tree.getByRole('searchbox', { name: 'Filter actions' });
      await filter.waitFor();
      const expand = tree.getByRole('button', { name: 'Expand all' });
      const collapse = tree.getByRole('button', { name: 'Collapse all' });
      const room = await tree.evaluate(el => {
        const main = el.closest('.ds-chrome__main');
        const list = el.querySelector(':scope > ul');
        return { width: el.clientWidth, main: main.scrollWidth - main.clientWidth,
          tree: el.scrollWidth - el.clientWidth, list: list.scrollWidth - list.clientWidth };
      });
      expect(room.width).toBeGreaterThan(540);
      expect(room.width).toBeLessThanOrEqual(760);
      expect.soft(room.main).toBeLessThanOrEqual(0);
      expect.soft(room.tree).toBeLessThanOrEqual(0);
      expect.soft(room.list).toBeLessThanOrEqual(0);
      const search = await filter.boundingBox();
      expect.soft(search.width).toBeGreaterThanOrEqual(200);
      for (const button of [expand, collapse]) {
        const box = await button.boundingBox();
        expect.soft(search.x + search.width).toBeLessThan(box.x);
        expect.soft(Math.abs(search.y - box.y)).toBeLessThan(2);
      }
      await expand.click();
      const action = tree.getByRole('link', { name: 'notifications.read', exact: true });
      await action.waitFor();
      if (picker) expect(await tree.getByRole('checkbox', { name: 'notifications.read' }).isChecked()).toBe(true);
      await collapse.click();
      await filter.fill('notifications');
      expect(await tree.getByRole('link').allTextContents()).toEqual(['notifications.read']);
    }
  } finally { await page.close(); }
}, 60000);

const previewServices = [
  'calendar', 'contacts', 'documents', 'downloads', 'household', 'inventory', 'messages', 'nfc',
  'notifications', 'playlists', 'recordings', 'reminders', 'schedules', 'subscriptions', 'transcripts', 'weather',
];

async function expectRolePreview(tree, names) {
  const group = tree.getByRole('button', { name: /^Shared services/, expanded: false });
  const preview = group.locator('.access-tree__names');
  const examples = names.slice(0, 5).join(', ');
  const omitted = names.length - 5;
  const expected = omitted > 0 ? examples + ', and ' + omitted + ' more' : examples;
  expect.soft(await preview.innerText()).toBe(expected);
  expect.soft(await tree.getByRole('button', { name: 'Shared services ' + expected, exact: true }).count()).toBe(1);
  const layout = await group.evaluate(el => {
    const row = el.closest('.access-tree__row');
    const box = row.getBoundingClientRect();
    const name = el.querySelector('.access-tree__group-name').getBoundingClientRect();
    const figure = row.querySelector('.access-tree__figure').getBoundingClientRect();
    const center = rect => (rect.top + rect.bottom) / 2;
    const icons = [...el.querySelectorAll('svg')].map(icon => icon.getBoundingClientRect());
    const text = el.querySelector('.access-tree__names');
    const range = document.createRange();
    // Count lines of text separately from the inline boxes that wrap each name.
    const lines = [...text.children].flatMap(part => {
      range.selectNodeContents(part);
      return [...range.getClientRects()];
    });
    return {
      clipped: [el, text].some(node => node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1),
      outside: [...icons, ...lines, figure].some(rect => rect.left < box.left - 1 || rect.right > box.right + 1 ||
        rect.top < box.top - 1 || rect.bottom > box.bottom + 1),
      iconSizes: icons.map(rect => Math.min(rect.width, rect.height)),
      offsets: icons.map(rect => Math.abs(center(rect) - center(name))),
      countOffset: Math.abs(center(figure) - center(name)),
      lines: new Set(lines.map(rect => Math.round(rect.top))).size,
    };
  });
  expect.soft(layout.clipped).toBe(false);
  expect.soft(layout.outside).toBe(false);
  expect.soft(layout.iconSizes).toHaveLength(2);
  for (const size of layout.iconSizes) expect.soft(size).toBeGreaterThanOrEqual(14);
  for (const offset of layout.offsets) expect.soft(offset).toBeLessThanOrEqual(3);
  if (tree.page().viewportSize().width >= 900) {
    expect.soft(layout.countOffset).toBeLessThanOrEqual(3);
    expect.soft(layout.lines).toBeLessThanOrEqual(2);
  }
}

async function expectSavedGroupCount(figure, expected) {
  const layout = await figure.evaluate(el => {
    const source = el.parentElement.querySelector('.access-tree__through');
    const range = document.createRange();
    range.selectNodeContents(source);
    const label = getComputedStyle(el, '::after').content;
    return {
      count: el.innerText + label.slice(1, -1),
      source: source.innerText,
      gap: range.getBoundingClientRect().left - el.getBoundingClientRect().right,
    };
  });
  expect.soft(layout.count).toBe(expected);
  expect.soft(layout.source).toBe('Named directly');
  expect.soft(layout.gap).toBeGreaterThanOrEqual(8);
}

it.each([1440, 900, 390])('Actions role preview shows complete names and a separate count at %i px', async width => {
  const page = await open('/role/tutor', width, false, 'wideRoleTree', true);
  try {
    for (const picker of [false, true]) {
      if (picker) await page.getByRole('button', { name: 'Edit', exact: true }).click();
      if (!picker) await openWhy(page);
      const tree = page.locator(picker ? '.access-tree--pick' : '.access-tree--given');
      const group = tree.getByRole('button', { name: /^Shared services/ });
      const filter = tree.getByRole('searchbox', { name: 'Filter actions' });
      const collapse = tree.getByRole('button', { name: 'Collapse all' });
      const ids = previewServices.map(service => service === 'nfc' ? 'nfc.tags.map' : service + '.read');
      const names = picker ? previewServices.map(service => service + '.*') : ids;
      await collapse.click();
      await expectRolePreview(tree, names);
      const figure = group.locator('xpath=..').locator('.access-tree__figure');
      expect.soft(await figure.innerText()).toBe(picker ? '15 of 18 actions held' : '16');
      const hit = await page.evaluate(tapAreas, { include: '.access-tree__control, .access-tree__filter input' });
      expect.soft(hit.small).toEqual([]);
      expect.soft(hit.meeting).toEqual([]);
      expect.soft(hit.missed).toEqual([]);
      expect.soft(hit.sideways).toEqual([]);
      await group.tap();
      expect(await group.getAttribute('aria-expanded')).toBe('true');
      expect(await group.locator('.access-tree__names').count()).toBe(0);
      await tree.getByRole('button', { name: 'Expand all' }).click();
      const links = tree.locator('.access-tree__leaf-name');
      for (const id of ids) expect.soft(await links.and(tree.getByRole('link', { name: id, exact: true })).count()).toBe(1);
      expect.soft(await tree.evaluate(el => [el, el.closest('.ds-chrome__main'), ...el.querySelectorAll('.access-tree__row')]
        .filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className))).toEqual([]);
      await filter.fill('ns');
      const matches = ['notifications', 'subscriptions', 'transcripts'];
      expect(await links.allTextContents()).toEqual(matches.map(service => service + '.read'));
      await collapse.click();
      await expectRolePreview(tree, matches.map(service => service + (picker ? '.*' : '.read')));
      if (!picker && width === 900) await expectSavedGroupCount(figure, '3 actions');
      await filter.fill('weather');
      expect(await links.allTextContents()).toEqual(['weather.read']);
      if (!picker && width === 900) {
        await collapse.click();
        await expectSavedGroupCount(figure, '1 action');
      }
      await filter.fill('');
    }
  } finally { await page.close(); }
}, 60000);

it.each([1440, 900, 390])('Actions role preview keeps the last keyboard entry above the review footer at %i px', async width => {
  const page = await open('/role/tutor', width, false, 'wideRoleTree', true);
  try {
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Tutor draft');
    const dock = page.locator('.access-dock--bar');
    await dock.waitFor();
    const tree = page.locator('.access-tree--pick');
    await tree.getByRole('button', { name: 'Expand all' }).click();
    const last = tree.locator('.access-tree__leaf-name').last();
    await tree.getByRole('button', { name: /^Shared services/ }).press('End');
    await expectVisibleKeyboardFocus(last);
    const clearance = await last.evaluate(el => document.querySelector('.access-dock').getBoundingClientRect().top -
      el.getBoundingClientRect().bottom);
    expect(clearance).toBeGreaterThanOrEqual(-1);
  } finally { await page.close(); }
}, 60000);

it.each([1440, 320])('Actions layout aligns the role tree filter and keeps parent links tappable at %i px', async width => {
  const page = await open('/role/tutor', width, false, 'roleTree', true);
  try {
    await openWhy(page);
    const tree = page.locator('.access-tree--given');
    const filter = tree.getByRole('searchbox', { name: 'Filter actions' });
    await filter.waitFor();
    expect(await filter.getAttribute('placeholder')).toBe('Filter actions');
    const controls = await tree.evaluate(el => [...el.querySelectorAll('.access-tree__control, input')]
      .map(node => node.getBoundingClientRect().toJSON()));
    expect(controls).toHaveLength(3);
    for (const box of controls) expect(Math.min(box.height, box.width)).toBeGreaterThanOrEqual(44);
    const [expand, collapse, search] = controls;
    if (width === 1440) {
      expect(Math.abs(search.top - expand.top)).toBeLessThan(2);
      expect(Math.abs(search.top - collapse.top)).toBeLessThan(2);
      expect(search.right).toBeLessThan(expand.left);
    } else {
      expect(search.bottom).toBeLessThanOrEqual(expand.top);
    }
    await tree.getByRole('button', { name: 'Expand all' }).tap();
    const role = tree.getByRole('link', { name: 'Reader', exact: true });
    await role.waitFor();
    expect(await role.getAttribute('href')).toBe('/admin/access/role/reader');
    expect(await tree.getByRole('link', { name: 'Older reader', exact: true }).count()).toBe(1);
    const hit = await page.evaluate(tapAreas, { include: '.access-tree__control, .access-tree__filter input' });
    expect.soft(hit.small).toEqual([]);
    expect.soft(hit.meeting).toEqual([]);
    expect.soft(hit.missed).toEqual([]);
    expect.soft(hit.sideways).toEqual([]);
    expect(await page.locator('.ds-chrome__main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  } finally { await page.close(); }
}, 60000);

it.each([[2520, 'light'], [1440, 'dark']])('Actions layout fits the initial controls and columns in Admin at %i px in %s', async (width, scheme) => {
  const page = await openMap('/actions', width, scheme, [['Lee', longName]]);
  try {
    await page.locator('.ds-chrome__nav').waitFor();
    await page.locator('.access-map__row[data-focus="nfc.tags.map"]').waitFor();
    const sizes = await page.evaluate(() => {
      const one = selector => document.querySelector(selector);
      const rect = el => el.getBoundingClientRect();
      const box = selector => rect(one(selector));
      const heading = box('.access-map__heading');
      const search = box('.access-map__search input');
      const modes = box('.access-map__modes > div');
      const picker = one('.access-map__controls select');
      const looking = rect(picker);
      const ruler = document.createElement('canvas').getContext('2d');
      ruler.font = getComputedStyle(picker).font;
      const longest = Math.max(...[...picker.options].map(item => ruler.measureText(item.textContent).width));
      const columns = document.querySelectorAll('.access-map__columns span');
      const rows = [...document.querySelectorAll('button.access-map__row')];
      const action = rect(columns[0]);
      const rules = rect(columns[1]);
      const sidebar = one('.ds-chrome[data-navigation="sidebar"] > .ds-chrome__nav:not([hidden])');
      const frame = getComputedStyle(sidebar.parentElement);
      const menu = rect(sidebar);
      return {
        menu: menu.width, rail: parseFloat(frame.getPropertyValue('--chrome-rail')),
        separation: box('.ds-chrome__main').left - menu.right,
        gap: parseFloat(frame.getPropertyValue('--chrome-gap')),
        scheme: document.documentElement.dataset.mantineColorScheme,
        widths: [search.width, modes.width, looking.width],
        gaps: [search.left - heading.right, modes.left - search.right, looking.left - modes.right],
        bottoms: [search.bottom, modes.bottom, looking.bottom],
        heights: [search.height, modes.height, looking.height],
        pickerRoom: looking.width - longest - 45,
        actionWidth: rules.left - action.left,
        alignment: rows.map(row => [rect(row.firstElementChild).left - action.left, rect(row.lastElementChild).left - rules.left]),
        scroll: one('.ds-chrome__main').scrollWidth - one('.ds-chrome__main').clientWidth,
      };
    });
    expect(sizes.rail).toBe(200);
    expect(sizes.menu).toBeCloseTo(sizes.rail);
    expect(sizes.separation).toBeGreaterThan(0);
    expect(sizes.separation).toBeCloseTo(sizes.gap);
    expect(sizes.scheme).toBe(scheme);
    const [search, modes, looking] = sizes.widths;
    expect(search).toBeGreaterThanOrEqual(330);
    expect.soft(search).toBeLessThanOrEqual(490);
    expect(modes).toBeGreaterThanOrEqual(180);
    expect.soft(modes).toBeLessThanOrEqual(220);
    expect(looking).toBeGreaterThanOrEqual(200);
    expect.soft(looking).toBeLessThanOrEqual(270);
    expect(sizes.pickerRoom).toBeGreaterThanOrEqual(0);
    expect(Math.min(...sizes.gaps)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...sizes.gaps)).toBeLessThanOrEqual(36);
    expect(new Set(sizes.bottoms).size).toBe(1);
    expect(Math.min(...sizes.heights)).toBeGreaterThanOrEqual(44);
    expect(sizes.actionWidth).toBeGreaterThanOrEqual(330);
    expect.soft(sizes.actionWidth).toBeLessThanOrEqual(480);
    expect(sizes.alignment.length).toBeGreaterThanOrEqual(3);
    for (const offset of sizes.alignment.flat()) expect(Math.abs(offset)).toBeLessThan(1);
    expect(sizes.scroll).toBeLessThanOrEqual(0);
  } finally { await page.close(); }
}, 60000);

it.each([[1440, 'light'], [320, 'dark']])('Actions layout pairs each API variant with its rule at %i px in %s', async (width, scheme) => {
  const page = await openMap('/apis?q=nfc/admin', width, scheme);
  try {
    const group = page.locator('.access-map__api');
    const links = group.getByRole('link');
    await links.first().waitFor();
    expect(await group.locator('code').allTextContents()).toEqual(['/device/:deviceId/nfc/admin']);
    const rows = await group.evaluate(el => {
      const box = node => node.getBoundingClientRect();
      const heading = box(document.querySelector('.access-map__columns span:last-child'));
      return [...el.querySelectorAll('a')].map(link => {
        const rule = link.parentElement.querySelector('.access-map__rule');
        if (!rule) return { id: link.dataset.focus, rule: null };
        const left = box(link);
        const right = box(rule);
        return {
          id: link.dataset.focus, text: rule.textContent, height: right.height, hit: [left.width, left.height],
          follows: link.nextElementSibling === rule, gap: right.top - left.bottom, end: right.bottom, top: left.top,
          center: (left.top + left.bottom - right.top - right.bottom) / 2, offset: right.left - heading.left,
        };
      });
    });
    expect(rows.map(row => row.id)).toEqual(['tags~map', 'tags~read', 'tags~remove']);
    for (const [i, row] of rows.entries()) {
      expect(row.follows).toBe(true);
      expect(row.text).toContain(['Map a tag on a phone', 'See what a tag does', 'Remove a tag'][i]);
      expect(row.text).toContain('Checks for itself');
      expect(row.text.includes('Also needs')).toBe(i !== 1);
      expect(Math.min(...row.hit)).toBeGreaterThanOrEqual(44);
      if (width > 900) {
        expect(Math.abs(row.center)).toBeLessThan(2);
        expect(Math.abs(row.offset)).toBeLessThan(1);
      } else {
        expect(row.gap).toBeGreaterThanOrEqual(0);
        expect(row.gap).toBeLessThanOrEqual(12);
        if (i > 0) expect(row.top).toBeGreaterThanOrEqual(rows[i - 1].end);
      }
    }
    expect(rows[2].text).toContain('phone proof');
    expect(rows[2].text).toContain('a fingerprint');
    expect(rows[2].text).toContain('a PIN');
    expect(rows[2].height).toBeGreaterThan(rows[1].height);
    await links.first().focus();
    await page.keyboard.press('ArrowDown');
    expect(await links.nth(1).evaluate(el => el === document.activeElement)).toBe(true);
    await page.keyboard.press('Tab');
    expect(await links.last().evaluate(el => el === document.activeElement)).toBe(true);
    await page.keyboard.press('Enter');
    await page.getByText('/api/v1/device/:deviceId/nfc/admin', { exact: true }).waitFor();
    expect(new URL(page.url()).searchParams.get('operation')).toBe('tags~remove');
    await page.goBack();
    await links.last().waitFor();
    expect(await links.last().evaluate(el => el === document.activeElement)).toBe(true);
    expect(await page.locator('.ds-chrome__main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  } finally { await page.close(); }
}, 60000);

it.each([[900, 'light'], [390, 'dark'], [320, 'light']])('Actions layout keeps long labels, the warning and selected coverage readable at %i px in %s', async (width, scheme) => {
  const label = 'Map a tag from the household phone while holding a second tag';
  const page = await openMap('/permissions?who=person%3Alee&permission=nfc.tags.map', width, scheme,
    [['Map a tag on a phone', label], ['Lee', longName], ['mentor', 'mentor-for-the-older-ones']]);
  try {
    const row = page.locator('.access-map__row[data-focus="nfc.tags.map"]');
    await row.getByText('Depends').waitFor();
    expect(await row.innerText()).toContain(label);
    expect(await row.innerText()).toContain('Phone A');
    expect(await row.getAttribute('aria-expanded')).toBe('true');
    expect(await page.locator('.access-map__mode[data-mode=warn]').innerText()).toContain('Sign-in and pairing checks');
    const picker = page.getByRole('combobox', { name: 'Looking at' });
    expect(await picker.inputValue()).toBe('person:lee');
    expect(await picker.locator('option:checked').textContent()).toBe(longName);
    const labelRoom = await picker.evaluate(el => {
      const style = getComputedStyle(el);
      const ruler = document.createElement('canvas').getContext('2d');
      ruler.font = style.font;
      return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        - ruler.measureText(el.selectedOptions[0].textContent).width;
    });
    expect.soft(labelRoom).toBeGreaterThanOrEqual(0);
    const sizes = await page.evaluate(() => {
      const fields = [...document.querySelectorAll('.access-map__controls :is(input, select, button)')];
      const main = document.querySelector('.ds-chrome__main');
      const overflow = [...document.querySelectorAll('.access-map__rows :is(strong, code, a, span)')]
        .filter(el => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0).map(el => el.textContent);
      return { height: Math.min(...fields.map(el => el.getBoundingClientRect().height)), overflow,
        scroll: main.scrollWidth - main.clientWidth, document: document.documentElement.scrollWidth - innerWidth };
    });
    expect(sizes.height).toBeGreaterThanOrEqual(44);
    expect(sizes.overflow).toEqual([]);
    expect(sizes.scroll).toBeLessThanOrEqual(0);
    expect(sizes.document).toBeLessThanOrEqual(0);
    await page.keyboard.press('/');
    const search = page.getByRole('searchbox', { name: /Find an action/ });
    expect(await search.evaluate(el => el === document.activeElement)).toBe(true);
    await search.fill('no such entry');
    await page.getByText(/No matches/).waitFor();
    expect(await row.count()).toBe(0);
    expect(await picker.inputValue()).toBe('person:lee');
  } finally { await page.close(); }
}, 60000);

it.each([[1440, 'dark'], [320, 'dark']])('Actions layout fits nine roles with a long name and a custom Admin color at %i px in %s', async (width, scheme) => {
  const long = 'WeekendHelper'.repeat(8);
  const page = await open('/roles', width, [['Helper', long]], scheme, true, true);
  try {
    const table = page.getByRole('table');
    const link = table.getByRole('link', { name: long, exact: true });
    await link.waitFor();
    expect(await table.locator('tbody tr').count()).toBe(9);
    expect(await table.getByRole('columnheader').allTextContents()).toEqual(['Role', 'People', 'Screens', 'Actions']);
    expect((await link.locator('xpath=ancestor::tr').getByRole('cell').allTextContents()).slice(0, 3))
      .toEqual(['2 people', 'Unknown', 'Unknown']);
    expect(await page.getByRole('searchbox', { name: 'Filter roles' }).isVisible()).toBe(true);
    expect(await page.locator('.access-map__body, .access-map__modes, .access-map__search').count()).toBe(0);
    const geometry = await link.evaluate(el => {
      const box = node => node.getBoundingClientRect();
      const heading = document.querySelector('.access-map h1');
      const table = el.closest('table');
      const cells = [...table.querySelectorAll('th, td, a')];
      const main = document.querySelector('.ds-chrome__main');
      return {
        color: getComputedStyle(heading).color,
        height: box(el).height,
        overflow: cells.filter(cell => cell.scrollWidth > cell.clientWidth + 1 && cell.clientWidth).map(cell => cell.textContent),
        width: main.scrollWidth - main.clientWidth,
        gap: box(heading).top - box(document.querySelector('.access-map__mode')).bottom,
      };
    });
    expect.soft(geometry.color).toBe('rgb(96, 165, 250)');
    expect.soft(geometry.height).toBeGreaterThanOrEqual(44);
    expect.soft(geometry.overflow).toEqual([]);
    expect.soft(geometry.width).toBeLessThanOrEqual(0);
    expect.soft(geometry.gap).toBeGreaterThanOrEqual(10);
    const hit = await page.evaluate(tapAreas, { include: '.access-map table a, .access-map table button' });
    expect.soft(hit.small).toEqual([]);
    expect.soft(hit.meeting).toEqual([]);
    expect.soft(hit.missed).toEqual([]);
    expect.soft(hit.sideways).toEqual([]);
    await link.focus();
    await page.keyboard.press('ArrowDown');
    const next = table.locator('tbody th a:focus');
    expect(await next.count()).toBe(1);
    expect(await next.innerText()).not.toBe(long);
    await link.click();
    await page.locator('.access-map__body').waitFor();
    await page.goBack();
    await link.waitFor();
    expect(await link.evaluate(el => el === document.activeElement)).toBe(true);
  } finally { await page.close(); }
}, 60000);

it.each([[1440, 'dark'], [320, 'light']])('Actions layout keeps the New role picker square and tappable at %i px in %s', async (width, scheme) => {
  const page = await openMap('/actions', width, scheme);
  try {
    await page.getByRole('combobox', { name: 'Looking at' }).selectOption('roles');
    await page.getByRole('link', { name: 'New role' }).click();
    const field = page.getByRole('textbox', { name: 'Name' });
    await field.waitFor();
    const help = page.locator('.access__form--role .mantine-InputWrapper-description').first();
    expect.soft(await help.innerText()).toBe('The ID is made from the name.');
    await field.fill('Night watch');
    expect.soft(await help.innerText()).toBe('Its ID will be night-watch and never changes.');
    await field.focus();
    const gap = await field.evaluate(el => el.getBoundingClientRect().top
      - document.getElementById(el.getAttribute('aria-describedby')).getBoundingClientRect().bottom);
    expect.soft(gap).toBeGreaterThanOrEqual(6);
    const form = await page.evaluate(() => {
      const box = el => el.getBoundingClientRect();
      const fields = [...document.querySelectorAll('.access__form--role > .mantine-InputWrapper-root')];
      const controls = fields.map(el => box(el.querySelector('.mantine-Input-wrapper')));
      const labels = fields.map(el => box(el.querySelector('label')));
      const head = document.querySelector('.access__head');
      const main = document.querySelector('.ds-chrome__main');
      return { heights: controls.map(el => el.height), tops: controls.map(el => el.top),
        labels: labels.map(el => el.top), gap: box(head).top - box(document.querySelector('.access-map__controls')).bottom,
        width: main.scrollWidth - main.clientWidth };
    });
    expect.soft(form.heights).toHaveLength(2);
    expect.soft(Math.min(...form.heights)).toBeGreaterThanOrEqual(44);
    expect.soft(form.heights[0]).toBeCloseTo(form.heights[1]);
    if (width === 1440) {
      expect.soft(form.tops[0]).toBeCloseTo(form.tops[1]);
      expect.soft(form.labels[0]).toBeCloseTo(form.labels[1]);
    } else {
      expect.soft(form.labels[1]).toBeGreaterThanOrEqual(form.tops[0] + form.heights[0]);
    }
    expect.soft(form.gap).toBeGreaterThanOrEqual(10);
    expect.soft(form.width).toBeLessThanOrEqual(0);
    expect.soft(await page.getByText('Gives 0 of 6 actions', { exact: true }).count()).toBe(1);
    const branch = page.locator('.access-map__group[data-focus=services]');
    if (await branch.getAttribute('aria-expanded') === 'false') await branch.click();
    const tick = page.locator('.access-map__tick input').first();
    await tick.waitFor();
    const geometry = await tick.evaluate(el => {
      const box = el.getBoundingClientRect();
      const target = el.closest('.access-map__tick').getBoundingClientRect();
      const name = el.closest('.access-map__item').querySelector('.access-map__name').getBoundingClientRect();
      return { width: box.width, height: box.height, target: [target.width, target.height],
        center: (box.top + box.bottom - name.top - name.bottom) / 2 };
    });
    expect.soft(geometry.width).toBeCloseTo(geometry.height);
    expect(geometry.width).toBeGreaterThanOrEqual(16);
    expect(geometry.width).toBeLessThanOrEqual(26);
    expect(Math.min(...geometry.target)).toBeGreaterThanOrEqual(44);
    expect.soft(Math.abs(geometry.center)).toBeLessThanOrEqual(3);
    const tree = await page.locator('.access-tree--pick .access-tree__tick input').evaluateAll(inputs => inputs.map(el => {
      const box = el.getBoundingClientRect();
      const name = el.closest('.access-tree__row').querySelector('.access-tree__name, .access-tree__leaf-name').getBoundingClientRect();
      return { width: box.width, height: box.height, center: (box.top + box.bottom - name.top - name.bottom) / 2 };
    }));
    expect(tree.length).toBeGreaterThan(0);
    for (const item of tree) {
      expect.soft(item.width).toBeCloseTo(item.height);
      expect.soft(Math.abs(item.center)).toBeLessThanOrEqual(3);
    }
    const hit = await page.evaluate(tapAreas, {
      include: '.access-map__tick input, .access-map__item:has(.access-map__tick) > .access-map__row, .access-tree--pick .access-tree__name',
    });
    expect.soft(hit.small).toEqual([]);
    expect.soft(hit.meeting).toEqual([]);
    expect.soft(hit.missed).toEqual([]);
    expect.soft(hit.sideways).toEqual([]);
    // Test the far corner of the hit area, beyond the artwork itself.
    await tick.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const box = await tick.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2 - 20, box.y + box.height / 2 - 20);
    expect(await tick.isChecked()).toBe(true);
    expect(await tick.evaluate(el => el.closest('.access-map__item').querySelector('button').getAttribute('aria-expanded'))).toBe('false');
  } finally { await page.close(); }
}, 60000);

it('reviews scoped variant IDs across HTTP and job pages and recovers a missing variant', async () => {
  const scopes = ['person', 'household', 'system'];
  function manifest(domain, count, personCount) {
    const permissions = scopes.map(scope => ({ id: domain + '.' + scope, scope, serviceId: domain, defaultRoles: [] }));
    const operations = Array.from({ length: count }, (_, i) => ({
      channel: 'http', operationId: domain + '.list', variant: String(i), operation: 'GET /' + domain,
      action: i < personCount ? permissions[0].id : domain === 'personal' ? permissions[1].id : permissions[2].id,
      access: 'protected',
    }));
    return { owner: '__app_modules/' + domain + '/fixture', permissions, operations };
  }
  const personal = manifest('personal', 146, 97);
  const other = manifest('learning', 1002, 595);
  other.operations.push(...other.operations.map(row => ({ ...row, operationId: 'fixture.job', channel: 'job', operation: 'fixture' })));
  personal.operations.push(...[1, 2, 3].map(i => ({ operationId: 'open.' + i, operation: 'GET /open/' + i, channel: 'http', access: 'public' })),
    { operationId: 'view', operation: '/personal', channel: 'spa', access: 'protected', action: 'personal.person' });
  const model = createAccessModel({ manifests: [personal, other], unchecked: { routes: 0, withoutRule: 0, undeclared: 0 } });
  let damaged = false;
  const serve = path => {
    const { pathname, searchParams } = new URL(path, 'http://access.test');
    const query = Object.fromEntries(searchParams);
    if (pathname.endsWith('/model')) return { status: 200, body: model.summary() };
    if (pathname.endsWith('/permission-tree')) return { status: 200, body: model.permissionTree() };
    if (!pathname.endsWith('/operation-tree')) return null;
    const body = model.operationTree({ ...query, rows: query.rows === '1', offset: Number(query.offset) });
    if (damaged && query.offset === '1000' && query.channel === 'http') body.items.pop();
    return { status: 200, body };
  };
  const page = await open('/actions?group=personal', 1440, false, null, true, false, false, null, serve);
  const shot = name => process.env.ACCESS_REVIEW_SHOTS && page.screenshot({ clip: { x: 240, y: 62, width: 1200, height: 782 }, path: path.join(process.env.ACCESS_REVIEW_SHOTS, name + '.png') });
  const panel = page.locator('.access-catalog-review');
  const choose = (name, value) => panel.getByRole('combobox', { name }).selectOption(value);
  async function verify(expected) {
    const ids = [];
    do {
      ids.push(...await panel.locator('article[data-variant]').evaluateAll(elements => elements.map(row => row.dataset.variant)));
      const next = panel.getByRole('button', { name: 'Next' });
      if (await next.isDisabled()) break;
      await next.click();
    } while (ids.length <= expected.length);
    expect(ids.sort()).toEqual(expected.map(row => row.operationId + (row.variant ? '~' + row.variant : '')).sort());
  }
  try {
    await panel.getByRole('button', { name: /Review domains/ }).click();
    expect(await panel.innerText()).toContain('Selected branch — Personal');
    await choose('Scope', 'person');
    expect(await panel.innerText()).toContain('Person (692)');
    expect(await panel.innerText()).toContain('Personal (97)');
    expect(await panel.innerText()).toContain('Learning (595)');
    expect(await panel.evaluate(element => getComputedStyle(element).display)).toBe('block');
    expect((await panel.locator('.access-catalog-review__filters').nth(1).boundingBox()).height).toBeLessThan(100);
    await shot('resolved');
    const entries = [...personal.operations, ...other.operations];
    await verify(entries.filter(row => row.channel === 'http' && row.action?.endsWith('.person')));
    await choose('Domain', 'personal');
    await verify(personal.operations.slice(0, 97));
    expect(page.url()).toContain('resourceScope=person');
    await choose('Scope', 'system');
    expect(await panel.innerText()).toContain('No entries match');
    await panel.getByText('Reset review').click();
    await verify(entries.filter(row => row.channel === 'http'));
    for (const scope of ['system', 'household']) {
      await choose('Scope', scope);
      await verify(entries.filter(row => row.channel === 'http' && row.action?.endsWith('.' + scope)));
    }
    await choose('Scope', '');
    await choose('Channel', 'job');
    await verify(entries.filter(row => row.channel === 'job'));
    damaged = true;
    await page.goto('http://access.test/?at=/admin/access/actions');
    const problem = page.locator('.access-map__problem');
    await problem.waitFor();
    expect(await problem.innerText()).toContain('Partial results');
    expect(await panel.count()).toBe(0);
    await shot('incomplete');
    damaged = false;
    await problem.getByRole('button').click();
    await panel.waitFor();
  } finally { await page.close(); }
}, 90000);
