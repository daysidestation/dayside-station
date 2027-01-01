import { loadYamlForUpdate } from '#system/utils/FileIO.mjs';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { readSchoolRecord } from '../../persistence/readSchoolRecord.mjs';

// A missing file starts a ledger. A damaged file must not clear an earlier
// receipt, reuse a study code or discard progress on a subsequent update.
export function readSchoolCalcRecord(file) {
  return readSchoolRecord('SchoolCalc record', () => loadYamlForUpdate(file, isRecord).value ?? null);
}
