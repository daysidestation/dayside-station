import path from 'path';
import { listFiles, readTextFromPath } from '#system/utils/FileIO.mjs';

/**
 * What a printer that exists only on disk captured before this process started:
 * the `<prefix>_<number>.json` files in its folder, in order, and the last
 * number used. A file that cannot be read is left out, and its number stays taken.
 *
 * @param {string} captureDir
 * @param {string} prefix
 * @param {Object} [logger]
 * @returns {{captures: Object[], last: number}}
 */
export function readSavedCaptures(captureDir, prefix, logger) {
  const numbered = listFiles(captureDir)
    .map((file) => ({ file, number: Number(new RegExp(`^${prefix}_(\\d+)\\.json$`).exec(file)?.[1]) }))
    .filter(({ number }) => number > 0)
    .sort((a, b) => a.number - b.number);
  const captures = numbered.flatMap(({ file }) => {
    try {
      return [JSON.parse(readTextFromPath(path.join(captureDir, file)))];
    } catch (error) {
      logger?.warn?.('virtual-printer.capture-unreadable', { file, error: error.message });
      return [];
    }
  });
  return { captures, last: numbered.at(-1)?.number ?? 0 };
}
