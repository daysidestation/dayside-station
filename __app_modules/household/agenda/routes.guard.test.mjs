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
 *    table and the server's own routers (`server/api`) write a path, and no code
 *    extends a table's answer with a further `/…` segment in a template literal
 *    (`${agendaApi.series(id)}/table`): a sub-route is the table's too.
 *    The dev preview and the journey test harness (`browser/admin/preview`,
 *    `browser/admin/journeys`) are scanned like shipped code, with one commented
 *    exclusion below (STAND_INS).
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
const SKIPPED = new Set(['node_modules', '__fixtures__']);
/*
 * The dev preview (`plannerPreview.jsx`, loaded only by `frontend/_agenda-planner-preview.html`)
 * and the journey harness (`journeys/harness.jsx`, imported only by tests) answer
 * other owners' requests in the page (content search, the gratitude roster) by
 * their paths, and those owners publish no route table to take them from. Only
 * there, only a path that is not the agenda's own may be spelled; an agenda path
 * comes from the table like everywhere else.
 */
const STAND_INS = new Set(['browser/admin/preview/plannerPreview.jsx', 'browser/admin/journeys/harness.jsx']);
const AGENDA_ROUTE = /['"`]\/(api\/v1\/)?admin\/content\/agendas\b/;
// The route table's builders, and any name a file binds to one (`const seriesPath = agendaApi.series`).
const TABLE_NAMES = ['agendaApi', 'agendaPages', 'AGENDA_ADMIN_API', 'AGENDA_ADMIN_PAGES'];
const TABLE_ALIAS = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:agendaApi|agendaPages|AGENDA_ADMIN_API|AGENDA_ADMIN_PAGES)\b/g;

/** `line` numbers (1-based) where a table answer is extended by a `/…` segment in a template literal. */
function extendedRoutes(text) {
  const names = new Set(TABLE_NAMES);
  for (const [, name] of text.matchAll(TABLE_ALIAS)) names.add(name);
  const extended = new RegExp(`\\$\\{\\s*(?:${[...names].map((name) => name.replace(/\$/g, '\\$')).join('|')})\\b[^}]*\\}\\/[^\\s\`?#]`);
  return text.split('\n').flatMap((line, index) => (extended.test(line) ? [index + 1] : []));
}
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
const spellsRoute = (file, line) => ROUTE.test(line) && (!STAND_INS.has(file) || AGENDA_ROUTE.test(line));

describe('agenda routes and actions come from their tables', () => {
  it('no agenda code outside the route table and server/api spells a route', () => {
    const hits = files
      .filter(({ file }) => !ROUTE_HOMES.includes(file) && !file.startsWith('server/api/') && !allowed(ROUTES_ALLOWED, file))
      .flatMap(({ file, text }) => text.split('\n').map((line, index) => (spellsRoute(file, line) ? `${file}:${index + 1}` : null)).filter(Boolean));
    expect(hits).toEqual([]);
  });

  it('scans the dev preview and the journey harness', () => {
    expect(files.map(({ file }) => file)).toEqual(expect.arrayContaining([...STAND_INS]));
  });

  it('catches a table answer extended by a further segment, through an alias too', () => {
    expect(extendedRoutes('const p = `${agendaApi.series(id)}/table`;')).toEqual([1]);
    expect(extendedRoutes('const seriesPath = agendaApi.series;\nrequest(`${seriesPath(id)}/commands/${op}/undo`);')).toEqual([2]);
    expect(extendedRoutes("const series = agendaApi.series(id);\ncall('POST', `${series}/archive`);")).toEqual([2]);
    expect(extendedRoutes('`${AGENDA_ADMIN_PAGES}/:seriesId`')).toEqual([1]);
    expect(extendedRoutes('request(`${agendaApi.table(id)}${query({ from })}`);')).toEqual([]);
    expect(extendedRoutes('`${other(id)}/table`')).toEqual([]);
  });

  it('no agenda code outside the route table and server/api extends a table answer', () => {
    const hits = files
      .filter(({ file }) => !ROUTE_HOMES.includes(file) && !file.startsWith('server/api/'))
      .flatMap(({ file, text }) => extendedRoutes(text).map((line) => `${file}:${line}`));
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
