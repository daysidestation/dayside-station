#!/usr/bin/env node
/**
 * Only the access layer refuses a caller for who they are.
 *
 * While the access mode is `off` or `warn` nobody at home is refused, and that holds only as long as no route has a
 * 401 or 403 of its own. This finds every line outside the access layer that names one, in a call, a helper, a table or
 * an error, and compares it with the reviewed lines (access-refusals.json). A new or changed line fails, and so does a
 * listed one that is gone: run with --write.
 *
 * It reads text. A status that arrives from elsewhere, or a refusal with another number, it does not see. CI runs it on
 * every push to main; the push hook runs it on the checkout, as an early warning.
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
/** Names a refusal: the status, one of the error classes, or a code that the error handlers turn into one. */
const REFUSAL = /\b40[13]\b|\bnew (?:Authorization|Authentication|Unauthorized|Forbidden|GuestForbidden)Error\(|'(?:authorization_denied|authentication_required)'/;
/** Reads somebody else's answer: `status === 403`, `[401, 403].includes(status)`. */
const READS = /[=!]==?\s*(?:40[13]\b|'(?:authorization_denied|authentication_required)')|\[[\d,\s]*\]\.includes\(/g;

export const watched = file => SERVER.test(file) && !/\.test\.mjs$/.test(file) && !ACCESS_LAYER.test(file);
/** The refusing lines of a file, without indentation, in order. A line that stands there twice counts twice. */
export const refusalsIn = text => text.replace(/^\s*\/\*[\s\S]*?\*\//gm, '').split('\n').map(line => line.trim())
  .filter(line => !line.startsWith('//') && REFUSAL.test(line.replace(READS, '')));

const without = (lines, others) => {
  const left = [...others];
  return lines.filter(line => {
    const at = left.indexOf(line);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
};

/** What changed between the reviewed list and the tree, one line for each refusal. */
export function compare(listed, found) {
  return [...new Set([...Object.keys(listed), ...Object.keys(found)])].sort().flatMap(file => [
    ...without(found[file] ?? [], listed[file] ?? []).map(line => `${file}: new: ${line.slice(0, 160)}`),
    ...without(listed[file] ?? [], found[file] ?? []).map(line => `${file}: gone: ${line.slice(0, 160)}`),
  ]);
}

function main() {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*.mjs'], { encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\n').filter(file => watched(file) && existsSync(file));
  const found = Object.fromEntries(files.map(file => [file, refusalsIn(readFileSync(file, 'utf8'))]).filter(([, lines]) => lines.length).sort(([a], [b]) => (a < b ? -1 : 1)));
  if (process.argv.includes('--write')) {
    writeFileSync(LIST, JSON.stringify(found, null, 2) + '\n');
    return;
  }
  const lines = compare(JSON.parse(readFileSync(LIST, 'utf8')), found);
  if (!lines.length) return console.log('audit:refusals passed');
  console.error(lines.join('\n'));
  console.error('\nA route does not refuse a caller for who they are: in Warn that locks out the household.'
    + '\nDeclare the permission and let the access layer decide; ask req.openAtHome where a route must know.'
    + '\nIf the 401 or 403 is about something else (a bad path, a wrong code), or a listed line only changed, run with --write and say why in the commit.');
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
