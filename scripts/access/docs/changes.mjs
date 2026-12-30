import { matchingApproval, canonical, reviewDigest } from './acknowledge.mjs';
import { project } from './project.mjs';

const auth = new Set(['access', 'action', 'additionalActions', 'additionalActionConditions',
  'security', 'caller', 'proof', 'scope', 'conditions', 'entryGates', 'actions', 'iam']);
const prose = new Set(['summary', 'description', 'examples', 'example', 'title', 'reason', 'sandbox']);
const breaks = new Set(['removal', 'required-input', 'auth', 'effects', 'defaults', 'narrowing', 'contract']);

function classify(before, after) {
  if (!before) return ['addition'];
  if (!after) return ['removal'];
  const kinds = new Set();
  const add = kind => kinds.add(kind);

  function visit(old, next, key, parent, response = false) {
    if (canonical(old) === canonical(next)) return;
    // Property names can coincide with annotations or schema keywords.
    if (['properties', 'responses', 'content', '$defs'].includes(parent)) {
      if (next === undefined) return add('removal');
      if (old === undefined) return add('addition');
      return visit(old, next, parent === 'properties' || parent === '$defs' ? 'schema' : 'entry', undefined, response || parent === 'responses');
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
          Object.hasOwn(next, child) ? next[child] : undefined, child, key, response || key === 'responses');
      }
      return;
    }
    // Treat unproved schema compatibility conservatively.
    if (parent === 'schema' || ['enum', 'type', 'pattern', 'const', 'oneOf', 'anyOf', 'allOf',
      'additionalProperties', 'format'].includes(key) || /^(min|max|exclusive)/.test(key)) return add('narrowing');
    add(next === undefined ? 'removal' : 'contract');
  }
  visit(before, after, 'row');
  return [...kinds].sort();
}

function index(rows) {
  const result = new Map(rows.map(row => [row.id, row]));
  if (result.size !== rows.length) throw new Error('Duplicate snapshot ID');
  return result;
}

// Supply the separately approved projection IDs for each revision. Omission
// selects nothing. Review records and unfiltered snapshots stay private.
export function compareDocs(before, after, phase, approvals = [], options = {}) {
  if (!['beta', 'stable'].includes(phase)) throw new Error('Unknown release phase');
  const old = index(before);
  const next = index(after);
  const published = index(project(before, options.beforeIds ?? []));
  const candidate = index(project(after, options.afterIds ?? []));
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
    const evidence = record(classify(prior, current));
    if (published.has(id) && !candidate.has(id)) record(['withdrawal']);
    if (!published.has(id) && candidate.has(id)) record(['publication']);
    if (candidate.has(id)) {
      const kinds = classify(published.get(id), candidate.get(id));
      if (kinds.length) {
        const entry = { id, kinds };
        if (kinds.some(kind => breaks.has(kind)) && evidence?.migration) entry.migration = evidence.migration;
        publicChanges.push(entry);
      }
    }
  }
  return { blocked: privateChanges.some(change => change.blocked), privateChanges, publicChanges };
}
