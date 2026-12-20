import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { writeTextFileAsync, createHardLinkAsync, deleteFileStrictAsync } from '#system/utils/FileIO.mjs';

// An occurrence item can have several launch receipts. Only its first finish counts.
export function completionRecorder({ codec, householdId, agendasDir }) {
  return async ({ source, ...event }) => {
    const decoded = codec.decode(source.ref);
    if (source.provider !== 'agenda' || decoded.householdId !== householdId)
      throw Error('Unknown assignment');
    const { occurrenceId, itemId } = decoded;
    const key = createHash('sha256')
      .update(JSON.stringify([occurrenceId, itemId]))
      .digest('hex');
    const dir = join(agendasDir(householdId), '.completion');
    const temp = join(dir, randomUUID());
    await writeTextFileAsync(temp, JSON.stringify({ occurrenceId, itemId, ...event }), {
      flag: 'wx',
      mode: 0o600,
    });
    try {
      await createHardLinkAsync(temp, join(dir, key + '.json'));
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    } finally {
      await deleteFileStrictAsync(temp);
    }
  };
}
