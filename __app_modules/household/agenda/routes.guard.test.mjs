import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Agenda code spells no route and no action list (agenda refactor, audit 7d and 7f).
 *
 * 1. Routes: every agenda URL comes from the agenda route table
 *    (`portable/agendaRoutes.mjs`), and another owner's from that owner's table
 *    (people: household-identity; participant launches: content-catalog). Only the
 *    table and the server's own routers (`server/api`) write a path. The dev preview
 *    and the journey test harness (`browser/admin/preview`, `browser/admin/journeys`)
 *    are not shipped and are not scanned.
 * 2. Actions: no inline list of content actions. The action vocabulary is
 *    content-catalog's.
 *
 * Shrink-only: each allowed file names the fix group that removes it.
 */
const root = path.dirname(fileURLToPath(import.meta.url));
const rel = (full) => path.relative(root, full).split(path.sep).join('/');
const ROUTE = /['"`]\/(api|admin|screens?|tv|app)\//;
const ACTION = "(open|play|queue|display|list|launch|read)";
const ACTION_LIST = new RegExp(`\\[\\s*['"]${ACTION}['"]\\s*,\\s*['"]${ACTION}['"]`);
const ROUTE_HOMES = ['portable/agendaRoutes.mjs'];
const SKIPPED = new Set(['node_modules', '__fixtures__', 'preview', 'journeys']);
const ROUTES_ALLOWED = Object.freeze([]);
const ACTIONS_ALLOWED = Object.freeze([]);

function sources(folder) {
  return readdirSync(folder).flatMap((name) => {
    const full = path.join(folder, name);
    if (statSync(full).isDirectory()) return SKIPPED.has(name) ? [] : sources(full);
    return /\.(mjs|js|jsx)$/.test(name) && !/\.test\.(mjs|js|jsx)$/.test(name) ? [full] : [];
  });
}

const files = sources(root).map((full) => ({ file: rel(full), text: readFileSync(full, 'utf8') }));
const allowed = (list, file) => list.some((entry) => entry.file === file);

describe('agenda routes and actions come from their tables', () => {
  it('no agenda code outside the route table and server/api spells a route', () => {
    const hits = files
      .filter(({ file }) => !ROUTE_HOMES.includes(file) && !file.startsWith('server/api/') && !allowed(ROUTES_ALLOWED, file))
      .flatMap(({ file, text }) => text.split('\n').map((line, index) => (ROUTE.test(line) ? `${file}:${index + 1}` : null)).filter(Boolean));
    expect(hits).toEqual([]);
  });

  it('no agenda code writes an inline action list', () => {
    const hits = files.filter(({ file, text }) => !allowed(ACTIONS_ALLOWED, file) && ACTION_LIST.test(text)).map(({ file }) => file);
    expect(hits).toEqual([]);
  });

  it('the route allowlist only shrinks: every allowed file still spells a route', () => {
    const spells = (file) => (files.find((entry) => entry.file === file)?.text ?? '').split('\n').some((line) => ROUTE.test(line));
    expect(ROUTES_ALLOWED.filter((entry) => !spells(entry.file))).toEqual([]);
  });

  it('the action allowlist only shrinks', () => {
    expect(ACTIONS_ALLOWED.filter((entry) => !ACTION_LIST.test(files.find(({ file }) => file === entry.file)?.text ?? ''))).toEqual([]);
  });
});
