import yaml from 'js-yaml';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { isContractOwnerPath, registryEntries, registryPath } from '#system/config/apiRegistry.mjs';

const shared = '__docs/reference/api/guides/';
const filename = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const stable = /^(guide|note)\.[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

function check(ok, message, operationIds) {
  if (!ok) throw Object.assign(new Error(message), { operationIds });
}

// Attach private diagnostic context at the innermost known dependency.
// A missing reverse reference belongs to its declaring operation only.
function checking(operationIds, work) {
  try { return work(); }
  catch (error) {
    error.operationIds ??= operationIds;
    throw error;
  }
}

// Reconcile before reading. Never open a path supplied by a Markdown link.
export function registeredGuides(paths, read, rows) {
  return checkSources(paths, read, rows, false);
}

export class GuideReferenceErrors extends AggregateError {}

// Check the unpublished draft graph without returning a selection.
export function checkWithheldGuides(paths, read, rows) {
  checkSources(paths, read, rows, true);
}

function checkSources(paths, read, rows, withheld) {
  const registry = yaml.load(read(registryPath));
  const owners = new Set(registryEntries(registry).map(entry => entry.owner));
  const expected = new Map();
  check(Array.isArray(registry.guides), 'Missing guides registry');
  for (const { path, id } of registry.guides) {
    check(path?.startsWith(shared) && filename.test(path.slice(shared.length)) &&
      !expected.has(path) && id?.startsWith('guide.'), 'Invalid guide registration ' + path);
    expected.set(path, id);
  }
  const files = {};
  for (const path of paths) {
    if (!path.endsWith('.md')) continue;
    if (path.startsWith(shared)) {
      check(expected.has(path), 'Unregistered guide ' + path);
    } else if (path.includes('/api.docs/')) {
      check(owners.has(path.split('/api.docs/')[0]), 'Unknown owner ' + path);
    } else continue;
    files[path] = read(path);
  }
  for (const [path, id] of expected) {
    check(files[path], 'Missing guide ' + path, operationIdsForGuide(rows, id));
  }
  return resolve(files, rows, expected, withheld);
}

function operationIdsForGuide(rows, id) {
  return rows.filter(row => id && row.documentation?.guide === id).map(row => row.id);
}

function inspectMarkdown(id, body) {
  const anchors = new Set();
  const links = [];
  function visit(node) {
    check(!['html', 'image', 'imageReference', 'definition', 'linkReference'].includes(node.type),
      id + ' unsupported Markdown ' + node.type);
    if (node.type === 'link') links.push(node);
    if (node.type === 'heading') {
      const text = node.children.map(child => child.value).join('');
      check(node.children.every(child => child.type === 'text') && /^[a-z0-9]+(?: [a-z0-9]+)*$/i.test(text),
        id + ' use simple heading words');
      const anchor = text.toLowerCase().replaceAll(' ', '-');
      check(!anchors.has(anchor), id + ' duplicate anchor ' + anchor);
      anchors.add(anchor);
    }
    node.children?.forEach(visit);
  }
  visit(fromMarkdown(body));
  return { anchors, links };
}

function parse(path, source, expected, withheld) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]+)$/.exec(source.replaceAll('\r\n', '\n'));
  check(match && match[2].trim(), 'Missing guide metadata or body ' + path);
  const meta = yaml.load(match[1], { schema: yaml.JSON_SCHEMA });
  const { id, audience, publication, operations, related } = meta;
  const owner = path.split('/api.docs/')[0];
  const note = path.includes('/api.docs/');
  check(typeof id === 'string' && stable.test(id) && id.startsWith(note ? 'note.' : 'guide.') &&
    (!expected.has(path) || expected.get(path) === id), 'Invalid guide ID ' + path);
  const prefix = note ? owner + '/api.docs/' : path.startsWith(shared) ? shared : 'guides/';
  check((!note || isContractOwnerPath(owner)) && path.startsWith(prefix) && filename.test(path.slice(prefix.length)), 'Invalid guide path ' + path);
  check(audience === 'self-hoster' && publication === (withheld ? 'withheld' : 'published'), id + ' requires public review');
  for (const list of [operations, related]) {
    check(Array.isArray(list) && list.every(item => typeof item === 'string') &&
      list.length === new Set(list).size, id + ' invalid dependencies');
  }
  check(operations.length && (!note || !related.length), id + ' invalid operations or related guides');
  const body = match[2];
  const markdown = inspectMarkdown(id, body);
  check(!note || !markdown.links.length, id + ' owner notes must be self-contained');
  return { guide: { id, audience, publication, operations, related, body }, ...markdown, path, note, owner };
}

export function resolveGuides(files, rows, expected = new Map()) {
  return resolve(files, rows, expected, false);
}

function resolve(files, rows, expected, withheld) {
  const docs = new Map();
  const operations = new Map(rows.map(row => [row.id, row]));
  for (const [path, source] of Object.entries(files)) {
    const doc = checking(operationIdsForGuide(rows, expected.get(path)), () => parse(path, source, expected, withheld));
    const { id } = doc.guide;
    check(!docs.has(id), 'Duplicate guide ' + id);
    docs.set(id, doc);
    for (const key of doc.guide.operations) {
      const row = operations.get(key);
      check(row && (withheld || row.publication?.visibility === 'published'), id + ' unavailable operation ' + key, doc.guide.operations);
      check(!doc.note || row.owner === doc.owner, id + ' wrong owner for ' + key, [key]);
    }
  }

  const active = new Set();
  const resolved = new Map();
  const usedNotes = new Set();
  function visit(id) {
    return checking(docs.get(id)?.guide.operations, () => visitGuide(id));
  }
  function visitGuide(id) {
    check(!active.has(id), 'Guide cycle at ' + id);
    if (resolved.has(id)) return resolved.get(id);
    const doc = docs.get(id);
    check(doc && !doc.note, 'Unknown guide ' + id);
    active.add(id);
    const { guide, links, anchors } = doc;
    const closure = new Set();
    for (const other of guide.related) {
      for (const key of visit(other).operations) closure.add(key);
    }
    const visiting = new Set();
    function visitOperation(key) {
      if (closure.has(key)) return;
      check(!visiting.has(key), id + ' operation cycle at ' + key);
      visiting.add(key);
      const row = operations.get(key);
      check(row && (withheld || row.publication?.visibility === 'published'), id + ' unavailable operation ' + key);
      for (const dependency of row.documentation?.related ?? []) visitOperation(dependency);
      visiting.delete(key);
      closure.add(key);
    }
    for (const key of guide.operations) visitOperation(key);

    const notes = new Set();
    let body = guide.body;
    for (const { url, position } of links.reverse()) {
      const [target, anchor, ...extra] = url.split('#');
      check(url && !extra.length && anchor !== '', id + ' invalid link ' + url);
      let headings = anchors;
      if (target.startsWith('api.docs/')) {
        const candidates = [...docs.values()].filter(note => note.note &&
          note.path === note.owner + '/' + target && note.guide.operations.every(key => guide.operations.includes(key)));
        check(candidates.length === 1 && anchor, id + ' unresolved owner note ' + url);
        const note = candidates[0];
        notes.add(note);
        usedNotes.add(note);
        headings = note.anchors;
        const { start, end } = position;
        const link = body.slice(start.offset, end.offset);
        check(link.endsWith('](' + url + ')'), id + ' use a plain owner link');
        body = body.slice(0, start.offset) + link.slice(0, -url.length - 1) + '#' + anchor + ')' + body.slice(end.offset);
      } else if (target) {
        check(guide.related.includes(target) || closure.has(target), id + ' undeclared link ' + target);
        headings = docs.get(target)?.anchors;
      }
      check(!anchor || headings?.has(anchor), id + ' missing anchor ' + url);
    }
    for (const note of notes) body += '\n\n' + note.guide.body;
    if (notes.size) {
      const combined = inspectMarkdown(id, body);
      for (const note of notes) {
        for (const anchor of note.anchors) check(combined.anchors.has(anchor), id + ' obscured anchor ' + anchor);
      }
    }
    active.delete(id);
    const result = { ...guide, body, operations: [...closure].sort() };
    resolved.set(id, result);
    return result;
  }

  if (withheld) for (const id of expected.values()) visit(id);
  // All draft guides have resolved at this point. Their reverse references
  // are independent, so check every row before reporting any failures.
  const failures = [];
  for (const row of rows) {
    const id = row.documentation?.guide;
    try {
      for (const dependency of row.documentation?.related ?? []) {
        check(operations.has(dependency), (id ?? row.id) + ' unavailable operation ' + dependency, [row.id]);
      }
      if (id) checking([row.id], () => check(visit(id).operations.includes(row.id), id + ' missing operation ' + row.id));
    } catch (error) {
      if (!withheld) throw error;
      failures.push(error);
    }
  }
  if (failures.length) throw new GuideReferenceErrors(failures, failures.map(error => error.message).join('\n'));
  for (const doc of docs.values()) {
    check(doc.note ? usedNotes.has(doc) : resolved.has(doc.guide.id), 'Unreachable ' + doc.guide.id, doc.guide.operations);
  }
  return [...resolved.values()].sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

export function affectedGuides(guides, operationId) {
  return guides.filter(guide => guide.operations.includes(operationId)).map(guide => guide.id).sort();
}
