import { describe, it, expect, vi } from 'vitest';
import { DataServiceAuthSessionStore } from './DataServiceAuthSessionStore.mjs';

function store({ now = '2026-09-11T10:00:00.000Z' } = {}) {
  let file = null;
  let clockValue = new Date(now);
  let n = 0;
  let failWrite = false;
  const dataService = { system: {
    read: () => structuredClone(file),
    write: (_path, value) => { file = structuredClone(value); },
    readStrictEntry: () => ({ found: file !== null, value: structuredClone(file) }),
    writeAtomic: (_path, value) => {
      if (failWrite) return false;
      file = structuredClone(value);
      return true;
    },
  } };
  const reopen = options => new DataServiceAuthSessionStore({
    dataService,
    clock: () => clockValue,
    idFn: () => `sid-${++n}`,
    logger: { info: vi.fn(), warn: vi.fn() },
    ...options,
  });
  return {
    s: reopen(), reopen, advance: ms => { clockValue = new Date(clockValue.getTime() + ms); },
    file: () => file, failWrite: () => { failWrite = true; },
  };
}

describe('DataServiceAuthSessionStore', () => {
  it('makes a session active, and revoking it makes it not', () => {
    const { s } = store();
    const { id } = s.create({ username: 'kckern' });
    expect(s.isActive(id)).toBe(true);
    expect(s.revoke(id)).toBe(true);
    // The whole point: the JWT is configured for ten years, so this record is
    // the only thing that can end a session.
    expect(s.isActive(id)).toBe(false);
  });

  it('never writes the token — a readable backup grants nobody anything', () => {
    const { s, file } = store();
    s.create({ username: 'kckern', userAgent: 'Mozilla/5.0', ip: '10.20.30.5' });
    const serialized = JSON.stringify(file());
    expect(serialized).not.toMatch(/eyJ/);        // no JWT
    expect(serialized).toContain('kckern');
    expect(serialized).toContain('10.20.30.5');
  });

  it('reports an unknown or absent id as inactive rather than throwing', () => {
    const { s } = store();
    expect(s.isActive('never-existed')).toBe(false);
    expect(s.isActive(null)).toBe(false);
    expect(s.revoke('never-existed')).toBe(false);
  });

  it('throttles last-seen, because this runs on every authenticated request', () => {
    const { s, advance, file } = store();
    const { id } = s.create({ username: 'kckern' });
    const created = file().sessions[0].lastSeenAt;
    advance(5_000);
    s.touch(id);
    expect(file().sessions[0].lastSeenAt).toBe(created);   // too soon to rewrite
    advance(120_000);
    s.touch(id);
    expect(file().sessions[0].lastSeenAt).not.toBe(created);
  });

  it('signs out everywhere else while keeping the device that asked', () => {
    const { s } = store();
    const phone = s.create({ username: 'kckern' });
    const laptop = s.create({ username: 'kckern' });
    const lost = s.create({ username: 'kckern' });
    expect(s.revokeAllExcept(laptop.id)).toEqual({ removed: 2 });
    expect(s.isActive(laptop.id)).toBe(true);
    expect(s.isActive(phone.id)).toBe(false);
    expect(s.isActive(lost.id)).toBe(false);
  });

  it('lists newest-seen first, so the device you are on is findable', () => {
    const { s, advance } = store();
    const first = s.create({ username: 'kckern' });
    advance(120_000);
    const second = s.create({ username: 'user_9' });
    advance(120_000);
    s.touch(first.id);
    expect(s.list().map(r => r.id)).toEqual([first.id, second.id]);
    expect(s.list()[0]).toMatchObject({ username: 'kckern' });
  });

  it('truncates a user agent instead of storing a paragraph', () => {
    const { s } = store();
    s.create({ username: 'kckern', userAgent: 'x'.repeat(500) });
    expect(s.list()[0].userAgent.length).toBe(180);
  });

  it('fails closed on a malformed file and keeps an absent store empty', () => {
    const malformed = { sessions: 'not-an-array' };
    const dataService = { system: { read: () => malformed, readStrictEntry: () => ({ found: true, value: malformed }) } };
    const s = new DataServiceAuthSessionStore({ dataService, logger: { info: vi.fn(), warn: vi.fn() } });
    expect(() => s.isActive('anything')).toThrow(expect.objectContaining({ code: 'store_unreadable' }));
    expect(() => s.list()).toThrow(expect.objectContaining({ code: 'store_unreadable' }));
    expect(store().s.list()).toEqual([]);
  });

  it('restricts resolve, list and revoke by the verified account and household after restart', () => {
    const { s, reopen } = store();
    const owner = { username: 'sam', accountId: 'shared', householdId: 'a' };
    const foreign = { ...owner, householdId: 'b' };
    const first = s.create(owner);
    s.create(foreign);
    const secondOwner = s.create({ ...owner, accountId: 'second' });
    const restarted = reopen();
    const request = { sid: first.id, ...owner };
    expect(restarted.resolve(request)).toMatchObject(owner);
    expect(restarted.resolve({ ...request, householdId: 'b' })).toBeNull();
    expect(restarted.resolve({ ...request, accountId: 'second' })).toBeNull();
    expect(restarted.list(owner).map(row => row.id)).toEqual([first.id]);
    expect(restarted.list({ householdId: 'a' }).map(row => row.id)).toEqual([first.id, secondOwner.id]);
    expect(restarted.revoke({ ...request, householdId: 'b' })).toBe(false);
    expect(restarted.revoke(request)).toBe(true);
    expect(reopen().resolve(request)).toBeNull();
  });

  it('keeps the shorter deadline across policy changes and distinguishes activity from polling', () => {
    const hour = 3_600_000;
    const { reopen, advance } = store();
    let policy = { absoluteLifetimeMs: 10 * 365 * 24 * hour, idleTimeoutMs: null };
    const open = () => reopen({ policyFor: () => policy });
    let scoped = open();
    const owner = { accountId: 'a1', householdId: 'a', username: 'sam' };
    const casual = scoped.create(owner);
    const active = scoped.create(owner);
    const request = { ...owner, sid: active.id };
    const readCasual = () => scoped.resolve({ ...owner, sid: casual.id });
    expect(scoped.resolve(request).absoluteDeadline).toBe(active.issuedAt + policy.absoluteLifetimeMs);

    policy = { absoluteLifetimeMs: 2 * hour, idleTimeoutMs: hour / 4 };
    advance(hour / 6);
    expect(readCasual().lastActivityAt).toBe(casual.issuedAt);
    const renewed = scoped.resolve({ ...request, activity: true });
    expect(renewed.lastActivityAt).toBe(active.issuedAt + hour / 6);
    expect(renewed.absoluteDeadline).toBe(active.issuedAt + 2 * hour);
    advance(hour / 6);
    policy = { absoluteLifetimeMs: 12 * hour, idleTimeoutMs: null };
    scoped = open();
    expect(readCasual()).toBeNull();
    expect(scoped.resolve(request).absoluteDeadline).toBe(active.issuedAt + 2 * hour);
    advance(hour / 6);
    expect(scoped.resolve({ ...request, activity: true })).toBeNull();
  });

  it('leaves the previous scoped sessions readable after a failed atomic revoke', () => {
    const { s, reopen, failWrite } = store();
    const account = { username: 'sam', accountId: 'a1', householdId: 'a' };
    const { id } = s.create(account);
    failWrite();
    expect(() => s.revoke({ sid: id, ...account })).toThrow(expect.objectContaining({ code: 'store_unreadable' }));
    expect(reopen().resolve({ sid: id, ...account })).toMatchObject(account);
  });
});

describe('DataServiceAuthSessionStore state path', () => {
  function pathStore(files) {
    const writes = [];
    const dataService = { system: {
      readStrictEntry: p => ({ found: Object.hasOwn(files, p), value: structuredClone(files[p]) }),
      writeAtomic: (p, v) => { writes.push(p); files[p] = structuredClone(v); return true; },
    } };
    const s = new DataServiceAuthSessionStore({ dataService, idFn: () => 'sid-new', logger: { info: vi.fn(), warn: vi.fn() } });
    return { s, writes };
  }

  it('reads legacy auth/sessions when state/auth-sessions is absent, writes only to the new path', () => {
    const files = { 'auth/sessions': { sessions: [{ id: 'old-1', username: 'alice', createdAt: '2026-01-01T00:00:00Z', lastSeenAt: '2026-01-01T00:00:00Z' }] } };
    const { s, writes } = pathStore(files);
    expect(s.isActive('old-1')).toBe(true);
    s.create({ username: 'alice' });
    expect(writes).toEqual(['state/auth-sessions']);
    expect(files['state/auth-sessions'].sessions.map(r => r.id)).toEqual(['old-1', 'sid-new']);
  });

  it('prefers state/auth-sessions when it exists', () => {
    const row = { username: 'a', createdAt: '2026-01-01T00:00:00Z', lastSeenAt: '2026-01-01T00:00:00Z' };
    const files = { 'state/auth-sessions': { sessions: [{ id: 'n', ...row }] }, 'auth/sessions': { sessions: [{ id: 'o', ...row }] } };
    const { s } = pathStore(files);
    expect(s.isActive('n')).toBe(true);
    expect(s.isActive('o')).toBe(false);
  });
});

it('ends the sessions of a device marked lost, and nobody else\'s', () => {
  let saved = null, mark = () => false;
  const store = new DataServiceAuthSessionStore({ logger: {}, deviceLost: id => mark(id), dataService: { system: {
    readStrictEntry: () => (saved ? { found: true, value: saved } : { found: false }),
    writeAtomic: (_path, value) => { saved = structuredClone(value); return true; },
  } } });
  const phone = store.create({ username: 'pat', deviceId: 'phone' }).id, laptop = store.create({ username: 'pat' }).id;
  expect([phone, laptop].map(id => store.isActive(id))).toEqual([true, true]);
  mark = id => id === 'phone';
  expect([phone, laptop].map(id => store.isActive(id))).toEqual([false, true]);
  expect(store.list().map(row => row.id)).toEqual([laptop]);
  mark = () => { throw new Error('unreadable'); };
  expect([phone, laptop].map(id => store.isActive(id))).toEqual([false, true]);
  // Ended for good: finding the phone does not bring the old session back.
  mark = id => id === 'phone';
  expect(store.revokeDevice('phone')).toEqual({ removed: 1 });
  mark = () => false;
  expect(store.isActive(phone)).toBe(false);
});
