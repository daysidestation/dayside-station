import {
  getLinkStatsIfPresent, keepUnreadableCopy, readBinaryFromPath,
} from '#system/utils/FileIO.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

// A device or day owns exactly one document. Never select a competing history,
// write over a link, or interpret an access error as a first launch.
export function readArcadeYaml(base, readForUpdate) {
  let file;
  for (const candidate of [base + '.yml', base + '.yaml']) {
    const entry = getLinkStatsIfPresent(candidate);
    if (!entry) continue;
    if (file || !entry.isFile()) {
      throw new InfrastructureError('Restore one regular Arcade record before retrying', { code: 'ARCADE_RECORD_AMBIGUOUS' });
    }
    file = candidate;
  }
  if (!file) return { file: base + '.yml', found: false };
  try {
    const result = readForUpdate(file);
    if (!result.found || result.file !== file) {
      throw new InfrastructureError('Arcade record changed while reading', { code: 'ARCADE_RECORD_CHANGED' });
    }
    return result;
  } catch (error) {
    if (!['YAML_MALFORMED', 'YAML_WRONG_SHAPE'].includes(error?.code)) throw error;
    // A parse failure is distinct from an empty document and from absence.
    return { file, found: true, malformed: true };
  }
}

export function preserveArcadeOriginal(file) {
  const copy = keepUnreadableCopy(file);
  if (!copy || !getLinkStatsIfPresent(copy)?.isFile() || !readBinaryFromPath(copy).equals(readBinaryFromPath(file))) {
    throw new InfrastructureError('Cannot verify a copy of the damaged Arcade record', { code: 'ARCADE_RECOVERY_FAILED' });
  }
}
