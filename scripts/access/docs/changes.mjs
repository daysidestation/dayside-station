import { matchingApproval, canonical, reviewDigest } from './acknowledge.mjs';
import { project } from './project.mjs';

const auth = new Set(['access', 'action', 'additionalActions', 'additionalActionConditions',
  'security', 'caller', 'proof', 'scope', 'conditions', 'entryGates', 'actions', 'iam']);
const prose = new Set(['summary', 'description', 'examples', 'example', 'title', 'reason', 'sandbox']);
const breaks = new Set(['removal', 'required-input', 'auth', 'effects', 'defaults', 'narrowing', 'contract']);

// Resolve only direct, owner-local response objects on comparison copies.
// Keep raw snapshots in the approval digest and out of the projection.
function comparable(row) {
  if (!row.responseRefs) return row;
  const { responseRefs, ...copy } = structuredClone(row);
  for (const [code, response] of Object.entries(copy.http.responses)) {
    if (Object.keys(response).length === 1 && Object.hasOwn(responseRefs, response.$ref)) {
      copy.http.responses[code] = responseRefs[response.$ref];
    }
  }
  return copy;
}

function extendsOpenObjects(old, next) {
  if (!Array.isArray(old) || !Array.isArray(next) || old.length !== next.length) return false;
  const names = new Set(old.flatMap(s => [...Object.keys(s?.properties ?? {}), ...s?.required ?? []]));
  return old.every((schema, i) => {
    if (schema?.type !== 'object' || !schema.properties || !next[i]?.properties ||
        Object.keys(schema).some(key => !['type', 'properties', 'required', 'description'].includes(key))) return false;
    const { properties, ...rest } = schema;
    const { properties: updated, ...current } = next[i];
    for (const name of Object.keys(updated)) {
      if (!Object.hasOwn(properties, name) && names.has(name)) return false;
      names.add(name);
    }
    return canonical(rest) === canonical(current) && Object.keys(properties).every(name =>
      Object.hasOwn(updated, name) && canonical(properties[name]) === canonical(updated[name]));
  });
}

function classify(before, after) {
  if (!before) return ['addition'];
  if (!after) return ['removal'];
  const kinds = new Set();
  const add = kind => kinds.add(kind);

  function visit(old, next, key, parent, response = false, additional) {
    if (canonical(old) === canonical(next)) return;
    if (response && key === 'schema' && old?.allOf && next?.allOf && Object.keys(old).length === 1 &&
        Object.keys(next).length === 1 && extendsOpenObjects(old.allOf, next.allOf)) return add('addition');
    // These dictionaries contain user-chosen names, including names like
    // "title" that would otherwise be mistaken for editorial annotations.
    if (['properties', '$defs', 'definitions', 'responses', 'content'].includes(key)) {
      const entry = ['responses', 'content'].includes(key) ? 'entry' : 'schema';
      for (const name of Object.keys(old ?? {})) {
        if (!Object.hasOwn(next ?? {}, name)) add('removal');
      }
      for (const [name, field] of Object.entries(next ?? {})) {
        if (Object.hasOwn(old ?? {}, name)) {
          visit(old[name], field, entry, undefined, response || key === 'responses');
        } else if (key === 'properties' && !response && additional !== false
            && field !== true && canonical(field) !== '{}' && canonical(field) !== canonical(additional)) {
          // An open request previously accepted this key under the fallback
          // schema. Require review unless compatibility is evident.
          add('narrowing');
        } else add('addition');
      }
      return;
    } else {
      if (auth.has(key)) return add('auth');
      if (['effects', 'effect'].includes(key)) return add('effects');
      if (['defaults', 'roleDefaults', 'default'].includes(key)) return add('defaults');
      if (key === 'visibility') return add('visibility');
      if (key === 'stability' || key === 'deprecated') {
        return add(next === 'deprecated' || next === true ? 'deprecation' : 'stability');
      }
      if (key === 'required') {
        if (response && Array.isArray(old) && old.some(name => !next?.includes(name))) add('removal');
        const added = Array.isArray(next) ? next.some(name => !old?.includes(name)) : next === true;
        if (response) {
          if (added) add('addition');
          return;
        }
        return add(added ? 'required-input' : 'addition');
      }
      if (key === 'parameters' || key === 'arguments') {
        const fields = list => Object.fromEntries((list ?? []).map(item => [JSON.stringify([item.in, item.name]), item]));
        const prior = fields(old);
        const current = fields(next);
        for (const name of Object.keys(prior)) if (!current[name]) add('removal');
        for (const [name, field] of Object.entries(current)) {
          if (!prior[name]) add(field.required ? 'required-input' : 'addition');
          else visit(prior[name], field, 'field');
        }
        return;
      }
      if (key === 'requestBody' && !old && next?.required) return add('required-input');
      if (key === 'enum' && old && (!next || old.every(item => next.includes(item)))) {
        return add(response ? 'contract' : 'addition');
      }
      if (prose.has(key) || (parent === 'documentation' && !['message', 'cli'].includes(key))) return add('editorial');
      if (key === 'publication') {
        if (old?.visibility !== next?.visibility) add('visibility');
        else add('editorial');
        return;
      }
    }
    if (old && next && typeof old === 'object' && typeof next === 'object'
        && !Array.isArray(old) && !Array.isArray(next)) {
      for (const child of new Set([...Object.keys(old), ...Object.keys(next)])) {
        visit(Object.hasOwn(old, child) ? old[child] : undefined,
          Object.hasOwn(next, child) ? next[child] : undefined, child, key, response, old.additionalProperties);
      }
      return;
    }
    // Treat unproved schema compatibility conservatively.
    if (parent === 'schema' || ['enum', 'type', 'pattern', 'const', 'oneOf', 'anyOf', 'allOf',
      'additionalProperties', 'format'].includes(key) || /^(min|max|exclusive)/.test(key)) return add('narrowing');
    add(next === undefined ? 'removal' : 'contract');
  }
  visit(comparable(before), comparable(after), 'row');
  return [...kinds].sort();
}

function index(rows) {
  const result = new Map(rows.map(row => [row.id, row]));
  if (result.size !== rows.length) throw new Error('Duplicate snapshot ID');
  return result;
}

// project strips IAM from wire rows. Rejoin only the reviewed byOperation
// facts for these IDs on the comparison copies. Only kind names leave classify.
function comparisonRows(rows, snapshot, ids) {
  return index(project(rows, ids).map(row => ({ ...row, iam: snapshot.get(row.id).iam })));
}

// Supply the separately approved projection IDs for each revision. Omission
// selects nothing. Review records and unfiltered snapshots stay private.
export function compareDocs(before, after, phase, approvals = [], options = {}) {
  if (!['beta', 'stable'].includes(phase)) throw new Error('Unknown release phase');
  const old = index(before);
  const next = index(after);
  const published = comparisonRows(before, old, options.beforeIds ?? []);
  const candidate = comparisonRows(after, next, options.afterIds ?? []);
  const privateChanges = [];
  const publicChanges = [];

  for (const id of [...new Set([...old.keys(), ...next.keys()])].sort()) {
    const prior = old.get(id);
    const current = next.get(id);
    function record(kinds) {
      if (!kinds.length) return;
      const breaking = kinds.some(kind => breaks.has(kind));
      const review = breaking || kinds.some(kind => ['visibility', 'withdrawal', 'publication'].includes(kind))
        || (phase === 'stable' && kinds.includes('deprecation'));
      const change = { phase, id, kinds, breaking, before: prior ?? null, after: current ?? null,
        wasPublished: published.has(id), published: candidate.has(id) };
      change.digest = reviewDigest(change);
      const evidence = review && matchingApproval(change, approvals, options);
      change.blocked = review && !evidence;
      privateChanges.push(structuredClone(change));
      return evidence;
    }
    const kinds = candidate.has(id) ? classify(published.get(id), candidate.get(id)) : [];
    // Resolved public schemas can reveal changes hidden by source indirection.
    // Include them in the review digest without exporting private classifications.
    const combined = new Set(classify(prior, current));
    if (published.has(id)) for (const kind of kinds) combined.add(kind);
    const evidence = record([...combined].sort());
    if (published.has(id) && !candidate.has(id)) record(['withdrawal']);
    if (!published.has(id) && candidate.has(id)) record(['publication']);
    if (kinds.length) {
      const entry = { id, kinds };
      if (kinds.some(kind => breaks.has(kind)) && evidence?.migration) entry.migration = evidence.migration;
      publicChanges.push(entry);
    }
  }
  return { blocked: privateChanges.some(change => change.blocked), privateChanges, publicChanges };
}
