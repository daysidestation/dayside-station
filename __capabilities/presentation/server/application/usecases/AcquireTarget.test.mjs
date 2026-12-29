import { it, expect, vi } from 'vitest';

const screen = { device: 'hall', kind: 'screen' };
const alias = { device: 'screen:wall', kind: 'screen' };
const context = owner => ({ owner, actor: 'operator', current: () => true, authorized: async () => true });

async function fixture() {
  const { AcquireTarget } = await import('./AcquireTarget.mjs');
  const gateway = {
    present: vi.fn(async () => ({ ok: true, status: 'sent' })),
    observe: vi.fn(() => ({ online: true })),
    release: vi.fn(),
  };
  const aliases = { 'screen:wall': 'hall' };
  const targets = new AcquireTarget({ gateway, resolveTarget: device => aliases[device] ?? device, clock: { now: () => 100 } });
  return { targets, aliases, gateway };
}

it('late stop cannot clear another owner', async () => {
  const { targets, gateway } = await fixture();
  const old = targets.acquire(context('show'), alias, 'main', 'exclusive');
  const secondAlias = targets.acquire(context('lesson'), screen, 'main', 'exclusive');
  expect(secondAlias).toEqual({ status: 'busy' });
  const leaving = Promise.withResolvers();
  gateway.release.mockReturnValueOnce(leaving.promise);
  expect(targets.release(old)).toBe(true);
  await vi.waitFor(() => expect(gateway.release).toHaveBeenCalledOnce());
  const active = targets.acquire(context('lesson'), screen, 'main', 'exclusive');
  expect(targets.release(old)).toBe(false);
  expect(active.owner).toBe('lesson');
  expect(active.generation).not.toBe(old.generation);
  expect(targets.release({ ...active })).toBe(false);
  const sent = await targets.present(active, { kind: 'play', content: 'sample:film' });
  expect(sent.confirmed).toBe(false);
  expect(gateway.release).toHaveBeenCalledTimes(1);
  expect(gateway.release.mock.calls[0][1].cancelled).toBe(true);
  leaving.resolve();
  expect(await targets.observe(old)).toBeNull();
  expect(await targets.observe(active)).toEqual({ online: true });
});

it('drops stale acknowledgements and queued writes on release', async () => {
  const { targets, gateway } = await fixture();
  const delayed = Promise.withResolvers();
  gateway.present.mockReturnValueOnce(delayed.promise);
  const previous = targets.acquire(context('show'), screen, 'primary');
  const old = targets.present(previous, { kind: 'play', content: 'old' });
  const queued = targets.present(previous, { kind: 'play', content: 'queued' });
  await vi.waitFor(() => expect(gateway.present).toHaveBeenCalledOnce());
  targets.release(previous);
  const next = targets.acquire(context('lesson'), alias, 'primary');
  delayed.resolve({ ok: true, status: 'on' });
  expect((await old).confirmed).toBe(false);
  expect((await queued).ok).toBe(false);
  expect(gateway.present).toHaveBeenCalledOnce();
  expect(await targets.observe(next)).toEqual({ online: true });
});

it.each(['revoked', 'moved'])('checks a %s target at dispatch', async change => {
  const { targets, aliases, gateway } = await fixture();
  let allowed = true;
  const handle = targets.acquire({ ...context('lesson'), authorized: async () => allowed }, alias, 'primary');
  const delayed = Promise.withResolvers();
  gateway.present.mockReturnValueOnce(delayed.promise);
  const first = targets.present(handle, { kind: 'control', action: 'left' });
  const queued = targets.present(handle, { kind: 'control', action: 'left' });
  await vi.waitFor(() => expect(gateway.present).toHaveBeenCalledOnce());
  if (change === 'revoked') allowed = false;
  else aliases[alias.device] = 'study';
  delayed.resolve({ ok: true, status: 'on' });
  expect((await first).confirmed).toBe(false);
  expect((await queued).ok).toBe(false);
  expect(await targets.observe(handle)).toBeNull();
  expect(gateway.present).toHaveBeenCalledOnce();
  expect(targets.acquire(context('show'), screen, 'primary').owner).toBe('show');
});

it('keeps ordered inputs and coalesces only waiting volume changes', async () => {
  const { targets, gateway } = await fixture();
  const handle = targets.acquire(context('lesson'), screen, 'primary');
  const commands = ['left', 'left', 20, 50, 'select'].map(value => targets.present(handle,
    typeof value === 'number' ? { kind: 'control', action: 'volume', value } : { kind: 'control', action: value }));
  await Promise.all(commands);
  expect(gateway.present.mock.calls.map(([, cue]) => cue.value ?? cue.action)).toEqual(['left', 'left', 50, 'select']);
});

it('an urgent stop preempts a running and queued display change', async () => {
  const { targets, gateway } = await fixture();
  const handle = targets.acquire(context('lesson'), screen, 'primary');
  const delayed = Promise.withResolvers();
  gateway.present.mockReturnValueOnce(delayed.promise);
  const first = targets.present(handle, { kind: 'play', content: 'a' });
  const next = targets.present(handle, { kind: 'play', content: 'b' });
  await vi.waitFor(() => expect(gateway.present).toHaveBeenCalledOnce());
  const stopped = await targets.present(handle, { kind: 'stop' });
  expect(stopped).toMatchObject({ ok: true, confirmed: false });
  expect(gateway.present.mock.calls.map(([, cue]) => cue.kind)).toEqual(['play', 'stop']);
  expect(gateway.present.mock.calls[0][2].cancelled).toBe(true);
  expect((await first).ok).toBe(false);
  expect((await next).ok).toBe(false);
  delayed.resolve({ ok: true, status: 'on' });
});

it('does not expose an observation after the handle changes during a read', async () => {
  const { targets, gateway } = await fixture();
  const handle = targets.acquire(context('lesson'), screen, 'primary');
  const delayed = Promise.withResolvers();
  gateway.observe.mockReturnValueOnce(delayed.promise);
  const reading = targets.observe(handle);
  await vi.waitFor(() => expect(gateway.observe).toHaveBeenCalledOnce());
  targets.release(handle);
  targets.acquire(context('show'), screen, 'primary');
  delayed.resolve({ content: 'private' });
  expect(await reading).toBeNull();
});
