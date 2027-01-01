import { loadYamlForUpdate, strictYamlExists } from '#system/utils/FileIO.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { readSchoolRecord } from '../../persistence/readSchoolRecord.mjs';

// A missing file starts a ledger. A damaged file must not clear an earlier
// receipt, reuse a study code or discard progress on a subsequent update.
export function readSchoolCalcRecord(file) {
  // Exact-path callers cannot safely save over a different extension.
  return readSchoolCalcDocument(file, { exact: true }).value;
}

export function readSchoolCalcDocument(file, { load, exact = false } = {}) {
  if (load) return { file, value: load(file) };
  return readSchoolRecord('SchoolCalc record', () => {
    const alternate = file.replace(/\.yml$/, '.yaml');
    const useAlternate = alternate !== file && strictYamlExists(alternate);
    if (useAlternate && (exact || strictYamlExists(file))) {
      throw Object.assign(new Error('Conflicting SchoolCalc files'), { code: 'YAML_AMBIGUOUS' });
    }
    const target = useAlternate ? alternate : file;
    return { file: target, value: loadYamlForUpdate(target, isRecord).value ?? null };
  });
}
