/**
 * Move the session media that older versions kept in one shared folder
 * (`media/fitness/sessions/{date}/{id}`) to the household that owns it
 * (`media/fitness/households/{household}/sessions/{date}/{id}`).
 *
 * Dry run by default: it lists the folders and writes nothing. A folder that
 * several households claim, or none, is listed and never moved.
 *
 * @module cli/lib/fitness/scopeHouseholdMedia
 */

import { LegacySessionMedia } from "../../server/adapters/persistence/LegacySessionMedia.mjs";
import { parseArgs, bool } from "./argv.mjs";
import { householdLayout } from "./context.mjs";

export const spec = {
  name: 'scope-households',
  summary: "move shared session media to its owning household's folder",
  usage: 'fitness media scope-households [--apply] [--json]',
  details: `  --apply           Move the folders with one clear owner (default: dry run)
  --json            Print the full lists as JSON

  Run --apply when no workout is being recorded. It can be run again: a file
  already moved is not touched. A file whose name is taken in the new place by
  different content stays, and is listed under "kept".`,
};

export async function run(argv, ctx, { log = console.log } = {}) {
  const { flags } = parseArgs(argv, { booleanFlags: ['apply', 'json'] });
  const apply = bool(flags, 'apply');
  const media = new LegacySessionMedia({ mediaRoot: ctx.mediaDir, configService: householdLayout(ctx.dataDir) });
  const found = media.index();
  const moved = apply ? found.owned.map(({ date, id }) => ({ date, id, ...media.relocate(date, id) })) : [];
  const kept = moved.filter((row) => row.kept.length > 0);
  const report = { applied: apply, ...found, moved, kept };
  if (bool(flags, 'json')) {
    log(JSON.stringify(report, null, 2));
    return report;
  }

  const files = (rows) => rows.reduce((sum, row) => sum + row.files, 0);
  const row = ({ date, id, households, files: count }) => `  ${date}/${id}  ${count} files  ${households.join(', ') || 'no session record'}`;
  log(`One owner:         ${found.owned.length} folders, ${files(found.owned)} files`);
  log(`Several claimants: ${found.shared.length} folders, ${files(found.shared)} files (left alone)`);
  found.shared.forEach((entry) => log(row(entry)));
  log(`No session record: ${found.unclaimed.length} folders, ${files(found.unclaimed)} files (left alone)`);
  found.unclaimed.forEach((entry) => log(row(entry)));
  if (!apply) {
    log('Dry run: nothing was moved. Use --apply to move the folders with one owner.');
    return report;
  }
  log(`Moved ${moved.reduce((sum, entry) => sum + entry.moved, 0)} files from ${moved.length} folders.`);
  kept.forEach(({ date, id, kept: names }) => log(`  kept in ${date}/${id}: ${names.join(', ')}`));
  return report;
}
