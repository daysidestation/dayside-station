// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { YamlSchoolCalcProgressRepository } from './YamlSchoolCalcProgressRepository.mjs';
import { YamlSchoolCalcResultLedger } from './YamlSchoolCalcResultLedger.mjs';
import { YamlSchoolCalcStudySessionRepository } from './YamlSchoolCalcStudySessionRepository.mjs';
import { ImportSchoolCalcResult } from '../../../application/schoolcalc/ImportSchoolCalcResult.mjs';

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

it.each(['yml', 'yaml'])('retains a previous sequence and compatible progress fields on .%s', async extension => {
  await progress.saveLatest({ ...position, annotation: 'retained', progress: { position: 7, custom: [1] } });
  const target = file.replace(/\.yml$/, '.' + extension);
  if (target !== file) fs.renameSync(file, target);
  const next = new YamlSchoolCalcProgressRepository({ directory });
  expect((await next.saveLatest({ ...position, sequence: 2 })).status).toBe('stale');
  await next.saveLatest({ ...position, sequence: 5, recordDigest: 'next', progress: { position: 8 } });
  expect(load(target).artifacts[position.artifactId]).toMatchObject({
    annotation: 'retained', sequence: 5, recordDigest: 'next', progress: { position: 8, custom: [1] },
  });
  expect(fs.readdirSync(directory)).toEqual([path.basename(target)]);
});

it('keeps a shared device from carrying annotations to another learner or module', async () => {
  const original = { ...position, learnerId: 'first', moduleId: 'first' };
  await progress.saveLatest({ ...original, annotation: 'first learner', progress: { position: 7, custom: 1 } });
  const next = { ...original, learnerId: 'second', sequence: 5, recordDigest: 'next' };
  await progress.saveLatest(next);
  expect(await progress.getLatest(position)).toEqual(next);
  await progress.saveLatest({ ...next, annotation: 'first module', sequence: 6, recordDigest: 'updated' });
  const changed = { ...next, moduleId: 'second', sequence: 7, recordDigest: 'other' };
  await progress.saveLatest(changed);
  expect(await progress.getLatest(position)).toEqual(changed);
});

it.each(['yml', 'yaml'])('keeps import state extensions and prevents demoting completed results on .%s', async extension => {
  await ledger.claimResult(claim);
  await ledger.saveImportState({ ...claim, state: { status: 'importing', custom: { retained: true } } });
  const target = file.replace(/\.yml$/, '.' + extension);
  if (target !== file) fs.renameSync(file, target);
  const next = new YamlSchoolCalcResultLedger({ directory });
  expect((await next.claimResult(claim)).status).toBe('resume');
  const complete = { status: 'complete', outcome: { status: 'accepted' } };
  await next.saveImportState({ ...claim, state: complete });
  expect(load(target).results[4].state).toMatchObject({ ...complete, custom: { retained: true } });
  await next.saveImportState({ ...claim, state: complete });
  const before = fs.readFileSync(target);
  for (const state of [{ status: 'importing' }, { status: 'complete', outcome: { status: 'duplicate' } }]) {
    await expect(next.saveImportState({ ...claim, state })).rejects.toThrow();
    expect(fs.readFileSync(target)).toEqual(before);
  }
  expect(await next.listAcknowledgedSequences(deviceId)).toEqual([4]);
  expect(fs.readdirSync(directory)).toEqual([path.basename(target)]);
});

it.each(['yml', 'yaml'])('keeps codes reserved and refuses contradictory open results on .%s', async extension => {
  const result = { resultDigest: 'old', outcome: 'passed', closedAt: at };
  await expect(studies.create({ ...study, result })).rejects.toThrow();
  expect(fs.existsSync(registry)).toBe(false);
  await studies.create(study);
  const target = registry.replace(/\.yml$/, '.' + extension);
  if (target !== registry) fs.renameSync(registry, target);
  const next = new YamlSchoolCalcStudySessionRepository({ directory });
  await expect(next.create({ ...second, code: study.code })).rejects.toMatchObject({ code: 'SCHOOLCALC_CODE_ALREADY_ALLOCATED' });
  await next.create(second);
  const document = load(target);
  document.sessions[study.studySessionId].result = result;
  const damaged = yaml.dump(document);
  fs.writeFileSync(target, damaged);
  await expect(next.close({ studySessionId: study.studySessionId, resultDigest: 'different', outcome: 'failed', closedAt: at }))
    .rejects.toMatchObject({ code: 'INVALID_SCHOOLCALC_STUDY_REGISTRY' });
  expect(fs.readFileSync(target, 'utf8')).toBe(damaged);
  expect(fs.readdirSync(directory)).toEqual([path.basename(target)]);
});

it('refuses conflicting, damaged and dangling alternate SchoolCalc files before mutation', async () => {
  for (const [primary, mutate] of [
    [file, () => ledger.claimResult(claim)],
    [file, () => progress.saveLatest(position)],
    [registry, () => studies.create(study)],
  ]) {
    const alternate = primary.replace(/\.yml$/, '.yaml');
    fs.writeFileSync(alternate, 'private: [');
    await expect(mutate()).rejects.toMatchObject({ code: 'YAML_MALFORMED' });
    expect(fs.existsSync(primary)).toBe(false);
    expect(fs.readFileSync(alternate, 'utf8')).toBe('private: [');
    fs.unlinkSync(alternate);
    await mutate();
    const original = fs.readFileSync(primary);
    fs.writeFileSync(alternate, original);
    await expect(mutate()).rejects.toThrow();
    expect(fs.readFileSync(alternate)).toEqual(original);
    fs.unlinkSync(alternate);
    fs.symlinkSync('missing', alternate);
    await expect(mutate()).rejects.toThrow();
    expect(fs.readlinkSync(alternate)).toBe('missing');
    expect(fs.readFileSync(primary)).toEqual(original);
    fs.unlinkSync(alternate);
    fs.unlinkSync(primary);
  }
});

it('keeps the first receipt when QR and relay report identical progress concurrently', async () => {
  const artifact = {
    artifactId: position.artifactId, platformId: 'sample',
    interpretation: { schema: 'school.calc.artifact-interpretation/v1',
      bundle: { lesson: { lessonId: 'lesson', modules: [{ moduleId: 'first' }] } } },
  };
  const importer = new ImportSchoolCalcResult({
    codecs: { decodeResult: record => ({ codec: { platformId: 'sample' }, result: record }) },
    devices: { getDevice: async () => ({ deviceId, platformId: 'sample', resolveLearnerKey: () => ({ learnerId: 'learner' }) }) },
    artifacts: { getArtifact: async () => artifact }, ledger, progress: new YamlSchoolCalcProgressRepository({
      directory: path.join(directory, 'progress'),
    }), grader: {},
  });
  const record = { ...position, kind: 'progress', learnerKey: 1, moduleIndex: 0, progress: { status: 'viewed', position: 1, total: 3 } };
  const reports = await Promise.all(['qr', 'relay'].map(transport => importer.execute({ record, transport })));
  expect(reports.map(report => report.status)).toEqual(['accepted', 'duplicate']);
  const entry = load(file).results[claim.sequence];
  expect(entry.state.outcome.status).toBe('accepted');
  expect(entry.arrivals.map(receipt => receipt.transport)).toEqual(['qr', 'relay']);
});
