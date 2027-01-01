// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlSchoolCalcProgressRepository } from './YamlSchoolCalcProgressRepository.mjs';
import { YamlSchoolCalcResultLedger } from './YamlSchoolCalcResultLedger.mjs';
import { YamlSchoolCalcStudySessionRepository } from './YamlSchoolCalcStudySessionRepository.mjs';

const deviceId = 'SAMPLE01';
const at = '2026-01-01T12:00:00.000Z';
const claim = { deviceId, sequence: 4, recordDigest: 'sample-entry' };
const position = { ...claim, artifactId: 'lesson-one', progress: { position: 7 } };
const study = {
  schema: 'school.calc.adaptive-study-session/v1', studySessionId: 'session-one', workSessionId: 'work-one',
  learnerId: 'learner-one', code: '001234', status: 'open', createdAt: at, curation: { bankRevision: 'revision-one' },
  artifact: { artifactId: 'lesson-one', byteDigest: 'sample' },
};
const second = { ...study, studySessionId: 'session-two', workSessionId: 'work-two', code: '002345' };
let directory, file, registry, progress, ledger, studies;
const load = target => yaml.load(fs.readFileSync(target, 'utf8'));
function extend(target) {
  const record = { ...load(target), extra: { retained: true } };
  fs.writeFileSync(target, yaml.dump(record));
  fs.chmodSync(target, 0o600);
  return record;
}
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(tmpdir(), 'study-record-'));
  file = path.join(directory, deviceId + '.yml');
  registry = path.join(directory, 'adaptive-study-sessions.yml');
  progress = new YamlSchoolCalcProgressRepository({ directory });
  ledger = new YamlSchoolCalcResultLedger({ directory });
  studies = new YamlSchoolCalcStudySessionRepository({ directory });
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(directory, { recursive: true, force: true });
});

async function assertRefused(target, mutate, invalid) {
  const beforeDamage = fs.readFileSync(target);
  for (const bytes of ['', 'null', 'false', '0', '[]', '{}', 'private_record: [broken', ...invalid]) {
    fs.writeFileSync(target, bytes);
    await expect(mutate()).rejects.toThrow();
    expect(fs.readFileSync(target, 'utf8')).toBe(bytes);
  }
  const read = fs.readFileSync;
  const denied = vi.spyOn(fs, 'readFileSync').mockImplementation((name, ...args) => {
    if (name === target) throw Object.assign(new Error('inaccessible'), { code: 'EIO' });
    return read(name, ...args);
  });
  try { await expect(mutate()).rejects.toMatchObject({ code: 'EIO' }); }
  finally { denied.mockRestore(); }
  expect(fs.readFileSync(target, 'utf8')).toBe(invalid.at(-1));
  fs.unlinkSync(target);
  fs.symlinkSync('missing-target', target);
  await expect(mutate()).rejects.toThrow();
  expect(fs.readlinkSync(target)).toBe('missing-target');
  fs.unlinkSync(target);
  fs.writeFileSync(target, beforeDamage);
}

it('retains progress for other artifacts and refuses stale replay after restart', async () => {
  await progress.saveLatest(position);
  const old = extend(file);
  const next = new YamlSchoolCalcProgressRepository({ directory });
  expect((await next.saveLatest({ ...position, sequence: 3 })).status).toBe('stale');
  await next.saveLatest({ ...position, artifactId: 'lesson-two' });
  expect(load(file)).toMatchObject(old);
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  expect(await next.getLatest(position)).toEqual(position);
});

it('refuses to replace unreadable or misidentified progress with a newer position', async () => {
  await progress.saveLatest(position);
  const valid = load(file);
  await assertRefused(file, () => progress.saveLatest({ ...position, sequence: 5 }), [
    yaml.dump({ ...valid, deviceId: 'other' }),
    yaml.dump({ ...valid, artifacts: new Date(at) }),
    yaml.dump({ ...valid, artifacts: { [position.artifactId]: { ...position, artifactId: 'different' } } }),
  ]);
  expect(await progress.getLatest(position)).toEqual(position);
  expect((await progress.saveLatest({ ...position, sequence: 5 })).status).toBe('accepted');
});

it('keeps acknowledged sequences and transport receipts when a later result is claimed', async () => {
  await ledger.claimResult(claim);
  await ledger.recordArrival({ ...claim, transport: 'qr', receivedAt: at });
  await ledger.saveImportState({ ...claim, state: { status: 'complete', outcome: { recorded: true } } });
  const old = extend(file);
  const next = new YamlSchoolCalcResultLedger({ directory });
  expect((await next.claimResult(claim)).status).toBe('duplicate');
  await next.claimResult({ ...claim, sequence: 5 });
  expect(load(file)).toMatchObject(old);
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  expect(await next.listAcknowledgedSequences(deviceId)).toEqual([4]);
});

it('refuses to issue a fresh claim over unreadable or inconsistent result history', async () => {
  await ledger.claimResult(claim);
  const valid = load(file);
  await assertRefused(file, () => ledger.claimResult(claim), [
    yaml.dump({ ...valid, deviceId: 'other' }),
    yaml.dump({ ...valid, results: new Date(at) }),
    yaml.dump({ ...valid, results: { 4: { ...valid.results[4], recordDigest: null } } }),
  ]);
  expect((await ledger.claimResult(claim)).status).toBe('resume');
});

it('preserves closed study codes and work session ownership after another issuance', async () => {
  await studies.create(study);
  await studies.close({ studySessionId: study.studySessionId, resultDigest: 'record-one', outcome: 'passed', closedAt: at });
  const old = extend(registry);
  const next = new YamlSchoolCalcStudySessionRepository({ directory });
  await next.create(second);
  expect(load(registry)).toMatchObject(old);
  expect(fs.statSync(registry).mode & 0o777).toBe(0o600);
  expect(await next.getByCode(study.code)).toMatchObject({ status: 'closed', result: { resultDigest: 'record-one' } });
  expect(await next.getByWorkSession(second.workSessionId)).toEqual(second);
});

it('prevents reissuing a study code from an unreadable or inconsistent registry', async () => {
  await studies.create(study);
  const valid = load(registry);
  await assertRefused(registry, () => studies.create({ ...second, code: study.code }), [
    yaml.dump({ ...valid, schema: 'future' }),
    yaml.dump({ ...valid, byCode: new Date(at) }),
    yaml.dump({ ...valid, byCode: {} }),
    yaml.dump({ ...valid, byWorkSession: { [study.workSessionId]: 'other' }, byCode: {} }),
  ]);
  expect(await studies.getByCode(study.code)).toEqual(study);
  await expect(studies.create({ ...second, code: study.code })).rejects.toMatchObject({ code: 'SCHOOLCALC_CODE_ALREADY_ALLOCATED' });
});
