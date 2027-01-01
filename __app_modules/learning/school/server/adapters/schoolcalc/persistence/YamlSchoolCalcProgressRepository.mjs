import path from 'node:path';
import { ISchoolCalcProgressRepository } from "../../../application/ports/ISchoolCalcProgressRepository.mjs";
import { DomainInvariantError } from '#domains/core/errors/index.mjs';
import { saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { readSchoolCalcDocument } from './readSchoolCalcRecord.mjs';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;

function validProgress(row, deviceId, artifactId) {
  return isRecord(row) && row.deviceId === deviceId && row.artifactId === artifactId
    && typeof artifactId === 'string' && artifactId.length > 0
    && Number.isSafeInteger(row.sequence) && row.sequence >= 0
    && typeof row.recordDigest === 'string' && row.recordDigest.length > 0;
}

function nextSnapshot(current, progress) {
  // Extensions are local to a learner and lesson. A different learner or
  // module on the same calculator starts with only its own snapshot.
  if (!current || current.learnerId !== progress.learnerId || current.lessonId !== progress.lessonId
    || current.moduleId !== progress.moduleId) return structuredClone(progress);
  const next = { ...current, ...progress };
  if (isRecord(current.progress) && isRecord(progress.progress)) {
    next.progress = { ...current.progress, ...progress.progress };
  }
  return structuredClone(next);
}

/** Highest-sequence progress snapshot per device/artifact. */
export class YamlSchoolCalcProgressRepository extends ISchoolCalcProgressRepository {
  #directory; #io; #writeChain = Promise.resolve();

  constructor({ directory, io = {} } = {}) {
    super();
    if (typeof directory !== 'string' || !directory) throw new Error('YamlSchoolCalcProgressRepository requires directory');
    this.#directory = directory;
    this.#io = { load: io.load, save: io.save ?? saveYamlToPathAtomic };
  }

  async saveLatest(progress) {
    const operation = this.#writeChain.then(() => {
      const { file, document } = this.#load(progress.deviceId);
      if (!validProgress(progress, progress.deviceId, progress.artifactId)) throw new Error('Invalid SchoolCalc progress');
      const current = document.artifacts[progress.artifactId] ?? null;
      if (current && progress.sequence < current.sequence) return { status: 'stale', progress: structuredClone(current) };
      if (current && progress.sequence === current.sequence) {
        if (current.recordDigest !== progress.recordDigest) {
          throw new DomainInvariantError('SchoolCalc progress sequence was reused with different content', {
            code: 'SCHOOLCALC_PROGRESS_CONFLICT',
          });
        }
        return { status: 'duplicate', progress: structuredClone(current) };
      }
      document.artifacts[progress.artifactId] = nextSnapshot(current, progress);
      this.#io.save(file, document, { noRefs: true, preserveMode: true });
      return { status: 'accepted', progress: structuredClone(progress) };
    });
    this.#writeChain = operation.catch(() => {});
    return operation;
  }

  async getLatest({ deviceId, artifactId }) {
    const current = this.#load(deviceId).document.artifacts[artifactId];
    return current ? structuredClone(current) : null;
  }

  #load(deviceId) {
    assertDeviceId(deviceId);
    const { file, value: loaded } = readSchoolCalcDocument(this.#path(deviceId), this.#io);
    if (loaded === null) return { file, document: { schema: 'school.calc.progress-ledger/v1', deviceId, artifacts: {} } };
    if (loaded?.schema !== 'school.calc.progress-ledger/v1' || loaded.deviceId !== deviceId
      || !isRecord(loaded.artifacts)
      || !Object.entries(loaded.artifacts).every(([id, entry]) => validProgress(entry, deviceId, id))) {
      throw new DomainInvariantError('SchoolCalc progress ledger is invalid', {
        code: 'INVALID_SCHOOLCALC_PROGRESS_LEDGER',
      });
    }
    return { file, document: loaded };
  }

  #path(deviceId) { assertDeviceId(deviceId); return path.join(this.#directory, `${deviceId}.yml`); }
}

function assertDeviceId(deviceId) {
  if (!SAFE_ID.test(deviceId || '')) throw new Error('SchoolCalc progress deviceId is unsafe');
}

export default YamlSchoolCalcProgressRepository;

