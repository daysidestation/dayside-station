// @vitest-environment node
/**
 * Household Share is an intake: somebody at home sends a thing to a target. Sharing with guests
 * (`__capabilities/sharing`) is another owner. A target here names no guest operation and no grant.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { GuestGateway } from '../../../../__capabilities/connectivity/server/public.mjs';
import { createSigner, randomId, signed } from '../../../../__capabilities/connectivity/portable/relay-v1/protocol.mjs';
import { Sharing } from '../../../../__capabilities/sharing/server/public.mjs';
import { ShareGateway } from './application/ShareGateway.mjs';
import { ShareRouter } from './application/ShareRouter.mjs';

const silent = { info() {}, warn() {}, debug() {}, error() {} };

it('IF12.1: the intake is built without the guest sharing owner or its transport', () => {
  const files = execFileSync('git', ['ls-files', '--', '__app_modules/household/share'], { encoding: 'utf8' })
    .split('\n').filter(file => /\.(mjs|jsx?)$/.test(file) && !/\.test\./.test(file));
  expect(files.length).toBeGreaterThan(5);
  const linked = files.filter(file => /__capabilities\/(sharing|connectivity)\//.test(readFileSync(file, 'utf8')));
  expect(linked).toEqual([]);
});

it('IF12.1: a target that takes a share is not an operation a guest can run', async () => {
  const deliver = vi.fn(async () => ({ ok: true }));
  const intake = new ShareRouter({ gateway: new ShareGateway({ logger: silent,
    destinations: [{ id: 'journal', accepts: () => true, deliver }] }), logger: silent });
  let saved;
  const sharing = new Sharing({ createId: randomId, digest: async text => text,
    store: { read: async () => saved, change: async act => { saved = act(saved); } } });
  expect(await intake.route({ text: 'a note', target: 'journal', username: 'user-a' })).toMatchObject({ routed: true });
  expect(await sharing.list()).toEqual([]);

  // A guest with a live session names the same target, first without a grant and then with one.
  const signer = await createSigner(), caller = await createSigner(), sent = [];
  const gatewayFor = operations => new GuestGateway({ installation: 'home', signer, sessions: sharing.sessions, access: sharing.access,
    operations, send: message => sent.push(message) });
  const ask = async (operations, grants) => {
    const { id } = await sharing.invite({ grants, lastsMs: 60_000, expiresAt: Date.now() + 60_000, by: 'owner' });
    const session = await sharing.sessions.redeem({ invitation: id, key: caller.key, prove: async () => true });
    const message = { type: 'request', id: randomId(), session: session.id, operation: 'journal', resource: 'journal',
      deadline: Date.now() + 5000, body: JSON.stringify({ text: 'a note' }) };
    await gatewayFor(operations).receive({ ...message, sig: await caller.sign(signed.ask('home', message)) });
    return sent.at(-1);
  };
  const other = [{ operation: 'albums.view', resource: 'lake' }], named = [{ operation: 'journal', resource: 'journal' }];
  expect(await ask(new Map(), named)).toMatchObject({ ok: false, code: 'unknown_operation' });
  expect(await ask(new Map([['journal', { run: deliver }]]), other)).toMatchObject({ ok: false, code: 'forbidden' });
  expect(deliver).toHaveBeenCalledTimes(1);
});
