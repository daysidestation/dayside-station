import { getLinkStatsIfPresent } from '#system/utils/FileIO.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

// Queue selection and receipt lookup both drive side effects. A tolerant
// display read would let an unreadable file authorize a second submission.
export function readJournalistRecord(user, path, username, valid, name, code) {
  try {
    const { found, value } = user.readStrictEntry(path, username);
    if (found === false && value == null) {
      // A dangling link is still an existing directory entry.
      if (!user.resolvePath || !getLinkStatsIfPresent(user.resolvePath(path, username))) return null;
    }
    if (found === true && valid(value)) return value;
  } catch {
    // Do not expose parser diagnostics containing personal text.
  }
  throw new InfrastructureError(`Cannot read or validate the ${name}`, { code });
}
