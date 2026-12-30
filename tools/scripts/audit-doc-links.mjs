#!/usr/bin/env node
/**
 * Check that the reference documentation points at things that exist.
 *
 *   node tools/scripts/audit-doc-links.mjs [--list]
 *
 * Two checks over every tracked Markdown page in `__docs/reference`:
 *   links  a relative link names a file in the repository, and its #fragment
 *          names a heading (or an explicit id) on that page
 *   paths  an inline-code path that starts at a source root exists
 *
 * A path that git ignores is build or test output, so naming it is fine.
 * Fenced code is not read. A path holding a placeholder ({id}, <name>, *, …) is
 * checked up to the last whole folder before the placeholder.
 *
 * When a page must mention a file that no longer exists, say in words that it is
 * gone and leave the path out, or mark the line `<!-- path:gone -->`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import yaml from 'js-yaml';
import { registeredRows } from '../../scripts/access/docs/model.mjs';

export const DOC_ROOT = '__docs/reference';
export const SOURCE_ROOTS = ['__app_modules', '__backend', '__capabilities', '__docs', '__platforms', 'frontend', 'shared', 'tests', 'tools', 'scripts', '_extensions', 'docs', 'cli'];

// These names are also ordinary folders inside a module, so a page may use them
// relative to the module it describes.
const ALSO_MODULE_FOLDERS = new Set(['shared', 'tests', 'tools', 'scripts', 'docs', 'cli']);

const PLACEHOLDER = /[{}<>*$…]|\.\.\./;

/** The id GitHub gives a heading. */
export function headingSlug(text) {
  return text.trim().toLowerCase()
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** Lines outside fenced code, with their 1-based numbers. */
export function proseLines(text) {
  const out = [];
  let fence = null;
  text.split('\n').forEach((line, index) => {
    const mark = line.match(/^\s*(?:>\s*)*(`{3,}|~{3,})/)?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null;
      return;
    }
    if (!fence) out.push({ line, number: index + 1 });
  });
  return out;
}

export function anchorsOf(text) {
  const seen = new Map();
  const anchors = new Set();
  for (const { line } of proseLines(text)) {
    const heading = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/)?.[1];
    if (heading !== undefined) {
      const slug = headingSlug(heading);
      const count = seen.get(slug) ?? 0;
      seen.set(slug, count + 1);
      anchors.add(count ? `${slug}-${count}` : slug);
    }
    for (const [, id] of line.matchAll(/<a\s+(?:id|name)="([^"]+)"/g)) anchors.add(id);
  }
  return anchors;
}

export function linksIn(line) {
  const bare = line.replace(/`[^`]*`/g, (code) => ' '.repeat(code.length));
  return [...bare.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)].map(([, target]) => target)
    .filter((target) => !/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(target));
}

/** Repository paths named in inline code, cut back to what can be checked. */
export function pathsIn(line) {
  const found = [];
  for (const [, code] of line.matchAll(/`([^`]+)`/g)) {
    const token = code.trim();
    if (/\s/.test(token)) continue;
    const root = token.split('/')[0];
    if (!SOURCE_ROOTS.includes(root) || !token.includes('/')) continue;
    let checked = token.replace(/(?::\d+(?:[-–]\d+)?(?:,\d+(?:[-–]\d+)?)*|#[^/]*|::.*)$/, '').replace(/[.,;:]+$/, '');
    if (PLACEHOLDER.test(checked)) {
      const whole = [];
      for (const part of checked.split('/')) { if (PLACEHOLDER.test(part)) break; whole.push(part); }
      checked = whole.join('/');
    }
    checked = checked.replace(/\/+$/, '');
    if (checked) found.push({ token, checked });
  }
  return found;
}

/**
 * @param {{pages: string[], read: (page: string) => string, exists: (path: string) => boolean, isGenerated?: (path: string) => boolean, existsInModule?: (path: string) => boolean, guideTargets?: Map<string, string|boolean|null>}} tree
 * @returns {Array<{page: string, line: number, kind: 'link'|'anchor'|'path', target: string}>}
 */
export function auditPages({ pages, read, exists, isGenerated, existsInModule, guideTargets }) {
  const issues = [];
  const anchorCache = new Map();
  const anchors = (page) => {
    if (!anchorCache.has(page)) anchorCache.set(page, anchorsOf(read(page)));
    return anchorCache.get(page);
  };
  for (const page of pages) {
    for (const { line, number } of proseLines(read(page))) {
      for (const target of linksIn(line)) {
        const [rawFile, fragment] = target.split('#');
        const reference = page.startsWith(DOC_ROOT + '/api/guides/') && guideTargets?.get(rawFile);
        if (reference === true && !fragment) continue;
        const file = typeof reference === 'string' ? reference :
          rawFile ? path.posix.normalize(path.posix.join(path.posix.dirname(page), decodeURI(rawFile))).replace(/\/$/, '') : page;
        if (!exists(file)) issues.push({ page, line: number, kind: 'link', target });
        else if (fragment && file.endsWith('.md') && !anchors(file).has(decodeURI(fragment).toLowerCase())) issues.push({ page, line: number, kind: 'anchor', target });
      }
      if (line.includes('<!-- path:gone -->')) continue;
      for (const { token, checked } of pathsIn(line)) {
        if (exists(checked)) continue;
        if (ALSO_MODULE_FOLDERS.has(checked.split('/')[0]) && existsInModule?.(checked)) continue;
        if (isGenerated?.(checked)) continue;
        issues.push({ page, line: number, kind: 'path', target: token });
      }
    }
  }
  return issues;
}

// Existence only. The guide resolver separately checks ownership, dependency
// closure, publication and supported Markdown before a journey can be emitted.
export function guideTargets(files, read) {
  const registry = yaml.load(read('__contracts/api.manifest.yml'));
  const targets = new Map(registry.guides.map(item => [item.id, item.path]));
  for (const row of registeredRows(files, read)) targets.set(row.id, true);
  for (const file of files.filter(name => name.includes('/api.docs/') && name.endsWith('.md'))) {
    const name = file.slice(file.indexOf('/api.docs/') + 1);
    targets.set(name, targets.has(name) ? null : file);
  }
  return targets;
}

/**
 * The files git knows about, and every folder that holds one. What merely sits on
 * this disk does not count, so a laptop and CI give the same answer.
 */
export function trackedTree(root) {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0')
    .filter((file) => file && existsSync(path.join(root, file)));
  const known = new Set(files);
  const read = page => readFileSync(path.join(root, page), 'utf8');
  for (const file of files) for (let dir = path.posix.dirname(file); dir !== '.' && !known.has(dir); dir = path.posix.dirname(dir)) known.add(dir);
  return {
    pages: files.filter((file) => file.startsWith(`${DOC_ROOT}/`) && file.endsWith('.md')),
    exists: (target) => known.has(target),
    isGenerated: (target) => spawnSync('git', ['check-ignore', '-q', '--no-index', target], { cwd: root }).status === 0,
    existsInModule: (target) => [...known].some((file) => file.endsWith(`/${target}`)),
    read,
    guideTargets: files.some(file => file.startsWith(DOC_ROOT + '/api/guides/')) ? guideTargets(files, read) : undefined,
  };
}

function main() {
  const root = path.resolve(import.meta.dirname, '../..');
  const tree = trackedTree(root);
  const issues = auditPages(tree);
  if (!issues.length) {
    console.log(`Doc link gate OK: ${tree.pages.length} reference pages checked.`);
    return;
  }
  const list = process.argv.includes('--list') ? issues : issues.slice(0, 60);
  for (const issue of list) console.error(`${issue.page}:${issue.line}  ${issue.kind}  ${issue.target}`);
  if (list.length < issues.length) console.error(`... ${issues.length - list.length} more (--list shows all)`);
  console.error(`Doc link gate FAILED: ${issues.length} broken references in ${new Set(issues.map((issue) => issue.page)).size} pages.`);
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
