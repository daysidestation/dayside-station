import { getLinkStatsIfPresent } from '#system/utils/FileIO.mjs';

/**
 * The strict read a save of one of a player's files starts from. Only a name with
 * nothing there is a missing file: a link whose target is gone is refused, or the
 * save would replace the link.
 * @returns {(userId: string) => { found: boolean, value: any }}
 */
export const readForUpdate = (dataService, name) => (userId) => {
  const entry = dataService.user.readStrictEntry(name, userId);
  if (!entry.found && getLinkStatsIfPresent(dataService.user.resolvePath(name, userId))) {
    throw Object.assign(new Error(`${name} is a link to a file that is not there`), { code: 'broken_link' });
  }
  return entry;
};
