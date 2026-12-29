import { describe, expect, it } from 'vitest';
import { anchorsOf, auditPages, headingSlug, linksIn, pathsIn } from '../../../tools/scripts/audit-doc-links.mjs';

const DIR = '__docs/reference';

function audit(files, options = {}) {
  const known = new Set();
  for (const file of Object.keys(files)) for (let at = file; at !== '.' && at; at = at.includes('/') ? at.slice(0, at.lastIndexOf('/')) : '') known.add(at);
  return auditPages({
    pages: Object.keys(files).filter((file) => file.startsWith(DIR) && file.endsWith('.md')),
    read: (page) => files[page],
    exists: (target) => known.has(target),
    ...options,
  }).map(({ line, kind, target }) => `${line} ${kind} ${target}`);
}

describe('reference documentation links', () => {
  it('accepts links, anchors and paths that exist', () => {
    expect(audit({
      [`${DIR}/a.md`]: '# A\n[b](b.md#two-words) and `tools/x.mjs:12-14`, `tools/{name}.mjs`',
      [`${DIR}/b.md`]: '## Two words',
      'tools/x.mjs': '',
    })).toEqual([]);
  });

  it('reports a missing file, a missing heading and a missing path with its line', () => {
    expect(audit({
      [`${DIR}/a.md`]: 'first\n[gone](gone.md)\n[b](b.md#nope)\n`tools/gone.mjs`',
      [`${DIR}/b.md`]: '# B',
      'tools/x.mjs': '',
    })).toEqual(['2 link gone.md', '3 anchor b.md#nope', '4 path tools/gone.mjs']);
  });

  it('skips fenced code, marked lines and generated output', () => {
    expect(audit({
      [`${DIR}/a.md`]: '```\n`tools/gone.mjs`\n```\n`tools/old.mjs` was removed <!-- path:gone -->\n`frontend/dist`',
      'tools/x.mjs': '',
    }, { isGenerated: (target) => target === 'frontend/dist' })).toEqual([]);
  });

  it('checks the folder before a placeholder', () => {
    expect(pathsIn('`tools/{a}/b.mjs` `frontend/src/<app>/x.js`').map((path) => path.checked)).toEqual(['tools', 'frontend/src']);
    expect(audit({ [`${DIR}/a.md`]: '`tools/gone/{name}.mjs`', 'tools/x.mjs': '' })).toEqual(['1 path tools/gone/{name}.mjs']);
  });

  it('lets a page name a folder of the module it describes', () => {
    const files = { [`${DIR}/a.md`]: '`cli/run.mjs`' };
    expect(audit(files)).toHaveLength(1);
    expect(audit(files, { existsInModule: (target) => target === 'cli/run.mjs' })).toEqual([]);
  });

  it('builds heading ids the way the site does', () => {
    expect(headingSlug('The practice menu (anytime — owner, 2026)')).toBe('the-practice-menu-anytime--owner-2026');
    expect([...anchorsOf('# Same\n# Same\n<a id="kept"></a>')]).toEqual(['same', 'same-1', 'kept']);
    expect(linksIn('[a](x.md) `[b](y.md)` [c](https://example.com) [d](/abs)')).toEqual(['x.md']);
  });
});
