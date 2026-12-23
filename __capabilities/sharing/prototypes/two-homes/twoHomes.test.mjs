// @vitest-environment node
/** Two separate households and one guest. Reference: __docs/reference/sharing/federation.md */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cloudflareRelay } from '../../../connectivity/conformance/cloudflare.mjs';
import { containerRelay, guestPage, picture, startHome } from './homes.case.mjs';

const until = check => vi.waitFor(check, { timeout: 15_000, interval: 50 });
const calendar = { family: [{ title: 'Recital', at: '2030-01-02', notes: 'private note' }], medical: [{ title: 'Checkup', at: '2030-01-03' }] };
const albums = { lake: { title: 'Lake days', folder: '/private/lake', photos: [{ id: 'one', caption: 'The boat', png: picture([40, 90, 160]) }, { id: 'two', caption: 'Lunch', png: picture([190, 120, 60]) }] },
  birthday: { title: 'Birthday', photos: [{ id: 'three', caption: 'Cake', png: picture([200, 80, 120]) }] } };
const shared = [{ operation: 'calendar.upcoming', resource: 'family', fields: ['title', 'at'] }];
const seen = { answer: [{ title: 'Recital', at: '2030-01-02' }] };
const oneAlbum = [{ operation: 'albums.view', resource: 'lake', fields: ['title', 'photos'] }, { operation: 'albums.photo', resource: 'lake' }];
const providers = {
  'one container': options => containerRelay({ folder: join(root, 'cloud'), ...options }),
  ...(process.env.MINIFLARE && { Cloudflare: async options => { const relay = await cloudflareRelay(options); return { ...relay, url: String(relay.url).replace('http', 'ws').replace(/\/$/, ''), stop: relay.close }; } }),
};
let root, open;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'dayside-two-homes-')); open = []; });
afterEach(async () => { for (const thing of open.reverse()) await thing.stop().catch(() => {}); rmSync(root, { recursive: true, force: true }); });
const keep = async thing => { const value = await thing; open.push(value); return value; };
const home = (name, data) => startHome(join(root, name), name, data).then(value => keep(value));
const connected = (one, count = 1) => until(async () => expect((await one.tell('relays')).filter(row => row.state === 'online')).toHaveLength(count));
async function enter(one, relay) { return one.tell('join', { url: relay.url, ...await (await relay.pair()).json() }); }

describe.each(Object.entries(providers))('through %s', (_name, start) => {
  it('shares one calendar with another household, and keeps the grant when the route changes', async () => {
    const cloud = await keep(start());
    const oak = await home('oak', { calendar, albums }), elm = await home('elm', { calendar: { family: [{ title: 'Market' }] } });
    await enter(oak, cloud);
    await connected(oak);
    const oakIs = await oak.tell('who'), elmIs = await elm.tell('who'), ask = (relay, operation = 'calendar.upcoming', resource = 'family') => elm.tell('ask', { url: relay.url, home: oakIs, operation, resource });
    expect(await ask(cloud)).toEqual({ code: 'session_invalid' });
    const grant = await oak.tell('trust', { key: elmIs.key, name: 'Elm', grants: shared });
    expect(await ask(cloud)).toEqual(seen);
    expect(await ask(cloud, 'calendar.upcoming', 'medical')).toEqual({ code: 'forbidden' });
    expect(await ask(cloud, 'albums.view', 'lake')).toEqual({ code: 'forbidden' });
    expect(await ask(cloud, 'http.get', 'http://192.0.2.1/')).toEqual({ code: 'unknown_operation' });

    // Oak also runs a relay at home, as it would on a WireGuard address. Nothing is granted again.
    const before = await oak.tell('shares'), inside = await keep(containerRelay({ folder: join(root, 'home-relay'), name: 'oak.home' }));
    await enter(oak, inside);
    await connected(oak, 2);
    expect(await ask(inside)).toEqual(seen);
    const [first] = await oak.tell('relays');
    await oak.tell('leave', { id: first.id });
    await until(async () => expect(await ask(cloud)).toEqual({ code: 'offline' }));
    expect(await ask(inside)).toEqual(seen);
    expect(await oak.tell('shares')).toEqual(before);

    // Taking it back works on every route, and survives a restart.
    await oak.tell('revoke', { id: grant });
    expect(await ask(inside)).toEqual({ code: 'session_invalid' });
    await oak.stop();
    const again = await home('oak');
    await connected(again);
    expect(await ask(inside)).toEqual({ code: 'session_invalid' });
    expect(await again.tell('local')).toEqual(calendar);
  }, 60_000);

  it('shows Grandma one album, once, until it is taken back', async () => {
    const page = await keep(guestPage()), relay = await keep(start({ guestOrigin: page.origin }));
    const oak = await home('oak', { calendar, albums });
    await enter(oak, relay);
    await connected(oak);
    const { installation, key } = await oak.tell('who');
    const invite = async (change = {}) => ({ ...await oak.tell('invite', { grants: oneAlbum, lastsMs: 60_000, expiresAt: Date.now() + 60_000, ...change }), relay: relay.url + '/guest', installation, key, album: 'lake' });
    const linkOf = ({ id, ...rest }) => page.link({ invitation: id, ...rest });
    const browser = await chromium.launch();
    open.push({ stop: () => browser.close() });
    const visit = async url => { const tab = await (await browser.newContext()).newPage(); await tab.goto(url); return tab; };

    const invitation = await invite(), link = linkOf(invitation), grandma = await visit(link);
    await grandma.getByRole('heading', { name: 'Lake days' }).waitFor();
    await grandma.getByAltText('Lunch').waitFor();
    await until(async () => expect(await grandma.locator('img').evaluateAll(images => images.map(image => image.naturalWidth))).toEqual([48, 48]));
    expect(grandma.url()).toBe(page.origin + '/sharing/guest/album.html');
    expect(await grandma.content()).not.toContain('/private');
    expect(page.seen.join() + oak.log()).not.toContain(invitation.secret);
    await grandma.reload();
    await grandma.getByRole('heading', { name: 'Lake days' }).waitFor();

    // Used, changed, out of date: the same words each time.
    const closed = tab => tab.getByText('This link is no longer active.').waitFor();
    await closed(await visit(link));
    await closed(await visit(linkOf({ ...await invite(), secret: 'changed' })));
    await closed(await visit(linkOf({ ...await invite({ expiresAt: Date.now() + 5 }) })));
    await closed(await visit(linkOf({ ...await invite(), album: 'birthday' })));

    // Taking back the invitation ends what it opened.
    expect(await oak.tell('revoke', { id: invitation.id })).toBe(true);
    await grandma.reload();
    await closed(grandma);
    expect(oak.log()).toContain('sharing.revoked');
  }, 60_000);
});

it('lets only the owner pair, comes back after an outage, and leaves the home working meanwhile', async () => {
  const folder = join(root, 'cloud'), relay = await containerRelay({ folder });
  open.push(relay);
  expect((await relay.pair('Bearer ' + 'x'.repeat(43))).status).toBe(403);
  const oak = await home('oak', { calendar }), elm = await home('elm');
  await enter(oak, relay);
  await connected(oak);
  const oakIs = await oak.tell('who');
  await oak.tell('trust', { key: (await elm.tell('who')).key, name: 'Elm', grants: shared });
  const ask = () => elm.tell('ask', { url: relay.url, home: oakIs, operation: 'calendar.upcoming', resource: 'family' });
  expect(await ask()).toEqual(seen);
  await relay.stop('SIGKILL');
  expect(await ask()).toEqual({ code: 'offline' });
  expect(await oak.tell('local')).toEqual(calendar);
  await keep(containerRelay({ folder, token: relay.token, port: relay.port }));
  await connected(oak);
  expect(await ask()).toEqual(seen);
  expect(readFileSync(join(folder, 'relay.json'), 'utf8')).not.toContain('Recital');
}, 60_000);
