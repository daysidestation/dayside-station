import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import YAML from 'yaml';
import { YamlPianoLearningStore } from './YamlPianoLearningStore.mjs';

const roots = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function store() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-learning-'));
  roots.push(root);
  return new YamlPianoLearningStore({
    usersDir: path.join(root, 'users'), assignmentsDir: path.join(root, 'household', 'programs'),
    clock: () => new Date('2026-08-12T17:00:00.000Z'),
  });
}

describe('YamlPianoLearningStore', () => {
  it('enrolls idempotently and removes only the requested program', () => {
    const subject = store();
    subject.enroll('learner4', 'hanon');
    subject.enroll('learner4', 'hanon');
    subject.enroll('learner4', 'scales');
    expect(subject.getEnrollments('learner4').map((entry) => entry.programId)).toEqual(['hanon', 'scales']);
    expect(subject.unenroll('learner4', 'hanon').map((entry) => entry.programId)).toEqual(['scales']);
  });

  it('guards assignment writes against stale teacher edits', () => {
    const subject = store();
    subject.putAssignment({ learnerId: 'learner4', programs: ['hanon'], assignedBy: 'dad', baseUpdatedAt: null });
    expect(() => subject.putAssignment({ learnerId: 'learner4', programs: [], assignedBy: 'dad', baseUpdatedAt: null }))
      .toThrow(/changed since/);
  });

  it('keeps one pending video checkpoint per content id', () => {
    const subject = store();
    subject.putPendingCheckpoint('learner4', { contentId: 'plex:123', title: 'First', requirement: { exercise_id: 'scale-c' } });
    subject.putPendingCheckpoint('learner4', { contentId: 'plex:123', title: 'Revised', requirement: { exercise_id: 'scale-d' } });
    expect(subject.getPendingCheckpoints('learner4')).toMatchObject([
      { contentId: 'plex:123', title: 'Revised', requirement: { exercise_id: 'scale-d' } },
    ]);
  });
});

describe('stored learning records', () => {
  let subject, learning, current, history;
  const assignment = { learnerId: 'learner', assignedBy: 'teacher', programs: ['scales'] };
  const read = file => YAML.parse(fs.readFileSync(file, 'utf8'));
  beforeEach(() => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-records-'));
    roots.push(root);
    const usersDir = path.join(root, 'users'), assignmentsDir = path.join(root, 'programs');
    subject = new YamlPianoLearningStore({ usersDir, assignmentsDir });
    learning = path.join(usersDir, 'learner/apps/piano/learning.yml');
    current = path.join(assignmentsDir, 'learner.yml');
    history = path.join(root, 'program-assignment-history/learner.yml');
    for (const file of [learning, current, history]) fs.mkdirSync(path.dirname(file), { recursive: true });
  });

  it('keeps extra fields and older enrollment and assignment history rows', () => {
    const extra = { note: 'prior' };
    const first = { programId: 'hanon', extra };
    fs.writeFileSync(learning, YAML.stringify({ enrollments: [first], extra }));
    fs.writeFileSync(current, YAML.stringify({ learnerId: 'learner', programs: ['hanon'], extra }));
    fs.writeFileSync(history, YAML.stringify({ history: [{ programs: ['hanon'], extra }], extra }));
    subject.enroll('learner', 'scales');
    subject.putAssignment(assignment);
    expect(read(learning)).toMatchObject({ extra, enrollments: [first, { programId: 'scales' }] });
    expect(read(current)).toMatchObject({ extra, ...assignment });
    expect(read(history)).toMatchObject({ extra, history: [{ programs: ['hanon'], extra }, assignment] });
  });
  it('keeps learner and household file modes through enrollment and assignment changes', () => {
    for (const file of [learning, current, history]) fs.writeFileSync(file, '{}', { mode: 0o600 });
    subject.enroll('learner', 'scales');
    subject.putAssignment(assignment);
    for (const file of [learning, current, history]) expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });
  it('refuses broken links without creating new learner or household records', () => {
    fs.symlinkSync('absent.yml', learning);
    expect(subject.getEnrollments('learner')).toEqual([]);
    expect(() => subject.enroll('learner', 'scales')).toThrow(expect.objectContaining({ code: 'YAML_DANGLING_LINK' }));
    expect(fs.readlinkSync(learning)).toBe('absent.yml');
    for (const [file, neighbor] of [[current, history], [history, current]]) {
      fs.symlinkSync('absent.yml', file);
      expect(() => subject.putAssignment(assignment)).toThrow(expect.objectContaining({ code: 'YAML_DANGLING_LINK' }));
      expect(fs.readlinkSync(file)).toBe('absent.yml');
      expect(fs.existsSync(neighbor)).toBe(false);
      fs.unlinkSync(file);
    }
  });
  it('refuses invalid learning or assignment files before replacing either assignment document', () => {
    for (const source of ['items: [broken', '[]', '', 'false', 'null']) {
      fs.writeFileSync(learning, source);
      expect(() => subject.enroll('learner', 'scales')).toThrow();
      expect(() => subject.unenroll('learner', 'hanon')).toThrow();
      expect(() => subject.putPendingCheckpoint('learner', { contentId: 'c', requirement: { exercise_id: 'a' } })).toThrow();
      expect(fs.readFileSync(learning, 'utf8')).toBe(source);
      for (const [target, neighbor] of [[current, history], [history, current]]) {
        fs.writeFileSync(target, source);
        fs.writeFileSync(neighbor, '{}');
        expect(() => subject.putAssignment(assignment)).toThrow();
        expect(fs.readFileSync(target, 'utf8')).toBe(source);
        expect(fs.readFileSync(neighbor, 'utf8')).toBe('{}');
      }
    }
    fs.writeFileSync(history, 'history: {old: row}');
    expect(() => subject.putAssignment(assignment)).toThrow();
    expect(fs.readFileSync(current, 'utf8')).toBe('{}');
    expect(fs.readFileSync(history, 'utf8')).toBe('history: {old: row}');
  });
  it('does not save an assignment when its history cannot be read', () => {
    fs.writeFileSync(history, 'history: []');
    const read = fs.readFileSync;
    const denied = vi.spyOn(fs, 'readFileSync').mockImplementation((name, ...args) => {
      if (name === history) throw Object.assign(new Error('read failed'), { code: 'EIO' });
      return read(name, ...args);
    });
    try {
      expect(() => subject.putAssignment(assignment)).toThrow(/read failed/);
      expect(fs.existsSync(current)).toBe(false);
      expect(read(history, 'utf8')).toBe('history: []');
    } finally { denied.mockRestore(); }
  });
});
