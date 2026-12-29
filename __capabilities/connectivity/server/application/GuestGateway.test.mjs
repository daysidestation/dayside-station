// @vitest-environment node
/** What may still leave the station when a session ends while its answer is being signed. */
import { expect, it, vi } from 'vitest';
import { createSigner, randomId, signed } from '../../portable/relay-v1/protocol.mjs';
import { GuestGateway } from './GuestGateway.mjs';

const until = check => vi.waitFor(check, { timeout: 5000, interval: 5 });

/** A gateway whose signer stops at the first success answer until `finish` is called. */
async function paused() {
  const caller = await createSigner(), real = await createSigner(), sent = [], sources = [];
  let clock = Date.now(), release, armed = true, stopped = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const state = { waiting: false };
  const signer = { key: real.key, sign: async parts => {
    if (armed && parts[0] === 'response' && parts.includes(true)) {
      armed = false; state.waiting = true;
      await gate;
    }
    return real.sign(parts);
  } };
  const sessions = new Map([['one', { id: 'one', key: caller.key, expiresAt: clock + 5000 }]]);
  const gateway = new GuestGateway({ installation: 'home', signer, send: message => sent.push(message), now: () => clock,
    sessions: { find: async id => sessions.get(id) ?? null,
      redeem: async ({ key }) => { const session = { id: 'new', key, expiresAt: clock + 5000 }; sessions.set('new', session); return session; } },
    access: { decide: async () => ({}) },
    operations: new Map(Object.entries({
      'albums.view': { run: async () => ({ title: 'Lake' }) },
      'metrics.live': { delivery: 'latest', subscribe: async ({ publish }) => { sources.push(publish); return () => { stopped += 1; }; } },
    })) });
  async function ask(type = 'request', operation = 'albums.view', { session = 'one', input = null } = {}) {
    const message = { type, id: randomId(), session, operation, resource: 'lake', deadline: clock + 10_000, body: JSON.stringify(input), ...(type === 'subscribe' && { credit: 4 }) };
    return { ...message, sig: await caller.sign(signed.ask('home', message)) };
  }
  return { gateway, sessions, sent, sources, ask, caller, finish: () => release(), pass: ms => { clock += ms; }, stopped: () => stopped,
    signing: () => until(() => expect(state.waiting).toBe(true)), answers: () => sent.filter(m => m.type === 'response') };
}

const endings = {
  'the session is revoked': home => home.gateway.revoke('one'),
  'the grant store drops the session': home => home.sessions.delete('one'),
  'the session expires': home => home.pass(6000),
};

it.each(Object.entries(endings))('IF12.4: %s during signing, so no success is sent', async (_name, end) => {
  const home = await paused();
  const asked = home.gateway.receive({ ...await home.ask(), via: 'c1' });
  await home.signing();
  end(home);
  home.finish();
  await asked;
  expect(home.answers()).toMatchObject([{ ok: false, code: 'session_invalid' }]);
  expect(JSON.stringify(home.sent)).not.toContain('Lake');
});

it.each([['the station loses its relay', home => home.gateway.disconnected('c')], ['the guest leaves', home => home.gateway.receive({ type: 'gone', via: 'c1' })]])(
  'IF12.4: %s during signing, so nothing is sent late, and a repeat still gets the answer', async (_name, end) => {
    const home = await paused(), message = await home.ask();
    const asked = home.gateway.receive({ ...message, via: 'c1' });
    await home.signing();
    await end(home);
    home.finish();
    await asked;
    expect(home.sent).toEqual([]);
    await home.gateway.receive({ ...message, via: 'c2' });
    expect(home.sent).toMatchObject([{ ok: true, via: 'c2', body: '{"title":"Lake"}' }]);
  });

it.each(Object.entries(endings))('IF12.4: %s while a repeated answer is signed, so the repeat gets no success', async (_name, end) => {
  const home = await paused(), message = await home.ask();
  // Both wait: the first for the signer, the repeat for its own signature.
  const first = home.gateway.receive({ ...message, via: 'c1' });
  await home.signing();
  const again = home.gateway.receive({ ...message, via: 'c2' });
  end(home);
  home.finish();
  await Promise.all([first, again]);
  expect(home.answers().map(m => m.ok)).toEqual([false, false]);
});

it.each(Object.entries(endings))('IF12.4: %s while a subscribe answer is signed, so the stream never starts', async (_name, end) => {
  const home = await paused();
  const asked = home.gateway.receive({ ...await home.ask('subscribe', 'metrics.live'), via: 'c1' });
  await home.signing();
  home.sources[0]({ heartRate: 120 });
  end(home);
  home.finish();
  await asked;
  expect(home.answers()).toMatchObject([{ ok: false, code: 'session_invalid' }]);
  await until(() => expect(home.stopped()).toBe(1));
  home.sources[0]({ heartRate: 130 });
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(home.sent.some(m => m.type === 'event')).toBe(false);
});

it('IF12.4: a session opened and revoked during signing is not handed over', async () => {
  const home = await paused();
  const asked = home.gateway.receive({ ...await home.ask('request', 'session.open', { session: 'none', input: { invitation: 'i', key: home.caller.key, proof: 'p' } }), via: 'c1' });
  await home.signing();
  home.gateway.revoke('new');
  home.finish();
  await asked;
  expect(home.answers()).toMatchObject([{ ok: false, code: 'session_invalid' }]);
});

it('IF12.4: a live session still gets its answer', async () => {
  const home = await paused();
  const asked = home.gateway.receive({ ...await home.ask(), via: 'c1' });
  await home.signing();
  home.finish();
  await asked;
  expect(home.answers()).toMatchObject([{ ok: true, body: '{"title":"Lake"}' }]);
});
