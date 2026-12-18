import path from 'node:path';
import { loadYaml, saveYamlToPathAtomic, deleteFileStrict } from '#system/utils/FileIO.mjs';

const write = (base, value) =>
  saveYamlToPathAtomic(base + '.yml', value, {
    durable: true,
    noRefs: true,
    skipInvalid: true,
    newFileMode: 0o600,
  });
function validate({ learnerId, courseId, day }) {
  if (
    ![learnerId, courseId].every((v) => typeof v === 'string' && /^[\w-]+$/.test(v)) ||
    !/^\d{4}-\d\d-\d\d$/.test(day)
  )
    throw Error('Invalid scope');
}
function finish(root, record) {
  validate(record.scope);
  const { courseId, day } = record.scope;
  write(path.join(root, 'restrictions'), record.safety);
  write(path.join(root, courseId, 'days', day), record.events);
  write(path.join(root, courseId, 'status'), record.status);
  deleteFileStrict(path.join(root, 'transaction.yml'), { durable: true });
}

// One synchronous critical section per commit in the school process. A
// learner-wide redo log is replayed before any course can be read again.
export class YamlGuidedLessonStore {
  constructor({ configService, afterJournal }) {
    this.config = configService;
    this.afterJournal = afterJournal;
  }
  root(scope) {
    validate(scope);
    return path.join(this.config.getUserDir(scope.learnerId), 'apps', 'school', 'guided-lesson');
  }
  read(scope) {
    const root = this.root(scope);
    const journal = loadYaml(path.join(root, 'transaction'));
    if (journal) finish(root, journal);
    return {
      scope,
      status: loadYaml(path.join(root, scope.courseId, 'status')) ?? {},
      events: loadYaml(path.join(root, scope.courseId, 'days', scope.day)) ?? [],
      safety: loadYaml(path.join(root, 'restrictions')) ?? {},
    };
  }
  update(scope, mutate, version) {
    const record = this.read(scope);
    const prior = record.status.version ?? 0;
    if (version !== undefined && prior !== version) throw Error('Stale write');
    const result = mutate(record);
    if (result?.then) throw Error('Asynchronous write');
    record.status.version = prior + 1;
    const root = this.root(scope);
    write(path.join(root, 'transaction'), record);
    this.afterJournal?.();
    finish(root, record);
    return record;
  }
}
