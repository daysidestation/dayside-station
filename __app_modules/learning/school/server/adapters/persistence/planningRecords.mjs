import path from 'node:path';
import { isRecord } from '#system/utils/canonicalJson.mjs';
import { loadYamlForUpdate } from '#system/utils/FileIO.mjs';

export const planRows = rows => Array.isArray(rows) && rows.every(isRecord);

// Before edit history was recorded a plan could contain just its current
// values. A damaged history must never be mistaken for an empty one.
export function readPlan(file, valid, { logger, event, forUpdate }) {
  try {
    return loadYamlForUpdate(file, raw => isRecord(raw) && valid(raw)
      && (raw.history === undefined || planRows(raw.history))).value;
  } catch (cause) {
    logger.error?.(event, { file });
    if (forUpdate) {
      throw new Error(`${path.basename(file)} exists but cannot be read — fix or move it before editing (${file})`, { cause });
    }
    return undefined;
  }
}
