import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlRemediationSessionRepository } from "./YamlRemediationSessionRepository.mjs";

const now = '2026-08-02T12:00:00.000Z';
const session = {
  schema: 'school.adaptive-remediation-session/v1', sessionId: 'rem_ABC123', learnerId: 'user_4',
  source: { surface: 'schoolcalc', endpointId: 'DEVICE01', externalId: 'DEVICE01:9' },
  status: 'offered', nextClientSequence: 0, createdAt: now,
};

function harness() {
  const files = new Map();
  const io = {
    load: (file) => structuredClone(files.get(file) ?? null),
    save: (file, value) => files.set(file, structuredClone(value)),
  };
  return { repository: new YamlRemediationSessionRepository({ directory: '/state/remediation', io }), files };
}

describe('stored remediation offers', () => {
  let directory, repository, file, index;
  const other = { ...session, sessionId: 'rem_XYZ987' };
  const read = name => yaml.load(fs.readFileSync(name, 'utf8'));
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'remediation-'));
    file = path.join(directory, session.sessionId + '.yml');
    index = path.join(directory, '_index.yml');
    repository = new YamlRemediationSessionRepository({ directory });
  });
  afterEach(() => { vi.restoreAllMocks(); fs.rmSync(directory, { recursive: true, force: true }); });

  it('keeps older offers and unknown record and index fields across a claim and a new offer', async () => {
    await repository.createOffer(session);
    const extra = { source: 'prior' };
    fs.writeFileSync(index, yaml.dump({ sessionIds: [session.sessionId], extra }));
    fs.writeFileSync(file, yaml.dump({ ...read(file), extra }));
    await repository.claimAction({ sessionId: session.sessionId, clientSequence: 0,
      payload: { action: 'start' }, payloadDigest: 'first', claimedAt: now });
    await repository.createOffer(other);
    expect(read(file)).toMatchObject({ extra, actions: { 0: { payloadDigest: 'first' } } });
    expect(read(index)).toMatchObject({ extra, sessionIds: [session.sessionId, other.sessionId] });
    expect(await repository.listAvailable({ surface: 'schoolcalc', endpointId: 'DEVICE01' })).toEqual([session, other]);
  });
  it('keeps the session and index modes on a new claim and offer', async () => {
    await repository.createOffer(session);
    for (const name of [file, index]) fs.chmodSync(name, 0o600);
    await repository.claimAction({ sessionId: session.sessionId, clientSequence: 0,
      payload: { action: 'start' }, payloadDigest: 'first', claimedAt: now });
    await repository.createOffer(other);
    for (const name of [file, index]) expect(fs.statSync(name).mode & 0o777).toBe(0o600);
  });
  it('refuses a broken record or index before writing any offer', async () => {
    for (const source of ['items: [broken', '', 'null', 'false', '[]', '{}', 'sessionIds: [null]']) {
      fs.writeFileSync(file, source);
      await expect(repository.createOffer(session)).rejects.toThrow();
      expect(fs.readFileSync(file, 'utf8')).toBe(source);
      expect(fs.existsSync(index)).toBe(false);
      fs.unlinkSync(file);
      fs.writeFileSync(index, source);
      await expect(repository.createOffer(session)).rejects.toThrow();
      expect(fs.readFileSync(index, 'utf8')).toBe(source);
      expect(fs.existsSync(file)).toBe(false);
      fs.unlinkSync(index);
    }
  });
  it('refuses unreadable files and restores a missing index entry on retry', async () => {
    await repository.createOffer(session);
    const readFile = fs.readFileSync;
    const original = [file, index].map(name => readFile(name, 'utf8'));
    const denied = vi.spyOn(fs, 'readFileSync').mockImplementation((name, ...args) => {
      if (name === file || name === index) throw Object.assign(new Error('read failed'), { code: 'EIO' });
      return readFile(name, ...args);
    });
    await expect(repository.createOffer(session)).rejects.toMatchObject({ code: 'EIO' });
    await expect(repository.createOffer(other)).rejects.toMatchObject({ code: 'EIO' });
    denied.mockRestore();
    expect([file, index].map(name => readFile(name, 'utf8'))).toEqual(original);
    const rename = fs.renameSync;
    const interrupted = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === index) throw new Error('index save failed');
      return rename(from, to);
    });
    await expect(repository.createOffer(other)).rejects.toThrow(/index save failed/);
    interrupted.mockRestore();
    await repository.createOffer(other);
    expect(read(index).sessionIds).toEqual([session.sessionId, other.sessionId]);
  });
});

describe('YamlRemediationSessionRepository', () => {
  it('creates one source-stable offer and lists it by generic surface identity', async () => {
    const { repository } = harness();
    await expect(repository.createOffer(session)).resolves.toMatchObject({ status: 'created' });
    await expect(repository.createOffer(session)).resolves.toMatchObject({ status: 'existing' });
    await expect(repository.listAvailable({ surface: 'schoolcalc', endpointId: 'DEVICE01' }))
      .resolves.toEqual([session]);
  });

  it('claims exact payload bytes once, leases work, and returns completed duplicates', async () => {
    const { repository } = harness();
    await repository.createOffer(session);
    const claim = {
      sessionId: session.sessionId, clientSequence: 0, payloadDigest: 'digest-a',
      payload: { action: 'start' }, claimedAt: now, leaseMs: 10_000,
    };
    await expect(repository.claimAction(claim)).resolves.toMatchObject({ status: 'new' });
    await expect(repository.claimAction({ ...claim, claimedAt: '2026-08-02T12:00:01.000Z' }))
      .resolves.toMatchObject({ status: 'busy' });
    await expect(repository.claimAction({ ...claim, payloadDigest: 'digest-b' }))
      .resolves.toMatchObject({ status: 'conflict' });
    const next = { ...session, status: 'active', nextClientSequence: 1 };
    await repository.completeAction({
      sessionId: session.sessionId, clientSequence: 0, payloadDigest: 'digest-a',
      session: next, response: { status: 'active' }, completedAt: '2026-08-02T12:00:02.000Z',
    });
    await expect(repository.claimAction({ ...claim, claimedAt: '2026-08-02T12:00:03.000Z' }))
      .resolves.toMatchObject({ status: 'duplicate', response: { status: 'active' } });
  });

  it('makes a failed model call immediately resumable without advancing sequence', async () => {
    const { repository } = harness();
    await repository.createOffer(session);
    const claim = {
      sessionId: session.sessionId, clientSequence: 0, payloadDigest: 'digest-a',
      payload: { action: 'start' }, claimedAt: now,
    };
    await repository.claimAction(claim);
    await repository.failAction({ ...claim, failedAt: '2026-08-02T12:00:05.000Z', error: new Error('offline') });
    await expect(repository.claimAction({ ...claim, claimedAt: '2026-08-02T12:00:06.000Z' }))
      .resolves.toMatchObject({ status: 'resume', action: { attempts: 2 } });
  });
});
