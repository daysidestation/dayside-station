#!/usr/bin/env node
/**
 * Only the access layer refuses a caller for who they are.
 *
 * While the access mode is `off` or `warn` nobody at home is refused, and that holds only as long as no route has a
 * 401 or 403 of its own. This counts them per file, outside the access layer, and compares with the reviewed list
 * (access-refusals.json). More than listed fails. Fewer fails too, so the list only gets shorter: run with --write.
 *
 *   node tools/scripts/audit-access-refusals.mjs [--write]
 *
 * __docs/reference/iam/warning-mode.md#who-may-refuse
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LIST = 'tools/scripts/access-refusals.json';
const SERVER = /^(?:__backend\/src|__app_modules\/.+\/server|__capabilities\/.+\/server)\/.+\.mjs$/;
/** What decides who may do what. A refusal belongs here. */
const ACCESS_LAYER = /^(?:__backend\/src\/(?:5_composition\/access|4_api\/middleware|3_applications\/auth|0_system\/http)\/|__backend\/src\/4_api\/v1\/routers\/(?:auth|scopedSessions)\.mjs$|__capabilities\/iam\/)/;
const REFUSAL = /\b(?:sendStatus|status|deny|refuse|fail)\(\s*(?:[^()\n]*\?\s*)?40[13]\b|\bstatus(?:Code)?\s*[:=]\s*(?:[^,;\n]*\?\s*)?40[13]\b|\bnew (?:Authorization|Authentication|Unauthorized|Forbidden|GuestForbidden)Error\(/g;

export const watched = file => SERVER.test(file) && !/\.test\.mjs$/.test(file) && !ACCESS_LAYER.test(file);
export const refusalsIn = text => (text.match(REFUSAL) ?? []).length;

/** What changed between the reviewed list and the tree, one line for each file. */
export function compare(listed, found) {
  const lines = [];
  for (const file of [...new Set([...Object.keys(listed), ...Object.keys(found)])].sort()) {
    const [was, is] = [listed[file] ?? 0, found[file] ?? 0];
    if (is > was) lines.push(`${file}: ${is - was} new refusal${is - was > 1 ? 's' : ''} (${was} listed, ${is} found)`);
    if (is < was) lines.push(`${file}: ${was - is} fewer than listed. Run with --write.`);
  }
  return lines;
}

function main() {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*.mjs'], { encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\n').filter(file => watched(file) && existsSync(file));
  const found = Object.fromEntries(files.map(file => [file, refusalsIn(readFileSync(file, 'utf8'))]).filter(([, count]) => count).sort());
  if (process.argv.includes('--write')) {
    writeFileSync(LIST, JSON.stringify(found, null, 2) + '\n');
    return;
  }
  const lines = compare(JSON.parse(readFileSync(LIST, 'utf8')), found);
  if (!lines.length) return console.log('audit:refusals passed');
  console.error(lines.join('\n'));
  console.error('\nA route does not refuse a caller for who they are: in Warn that locks out the household.'
    + '\nDeclare the permission and let the access layer decide; ask req.openAtHome where a route must know.'
    + '\nIf the 401 or 403 is about something else (a bad path, a wrong code), run with --write and say why in the commit.');
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
