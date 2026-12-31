import { createHash } from 'node:crypto';
import { canonical } from './acknowledge.mjs';

const components = ['openapi', 'asyncapi', 'operations', 'iam', 'cli', 'jobs',
  'extensions', 'guides', 'examples', 'search', 'changes'];
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const version = value => value === null || (typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,127}$/.test(value));
const revision = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);

function validateStamp(stamp) {
  const { format, sourceSha, docsSha, buildUtc, softwareTag, workerVersion } = stamp;
  if (Object.keys(stamp).length !== 6 || format !== 1 || !revision(sourceSha) || !revision(docsSha)
      || !version(softwareTag) || !version(workerVersion) || typeof buildUtc !== 'string'
      || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(buildUtc)
      || new Date(buildUtc).toISOString() !== buildUtc.replace(/(:\d\d)Z$/, '$1.000Z')) {
    throw new Error('Invalid documentation stamp');
  }
}

// Sort set-valued indexes only. Action prerequisites, CLI arguments,
// examples and arrays in user-supplied JSON all carry ordering semantics.
function ordered(name, value) {
  if (name === 'iam') {
    const graph = structuredClone(value);
    for (const index of ['byAction', 'byRole', 'byResource']) {
      for (const node of Object.values(graph[index] ?? {})) {
        node.operations.sort();
        node.resources?.sort();
        node.actions?.sort();
      }
    }
    return graph;
  }
  if (['examples', 'openapi', 'asyncapi'].includes(name)) return value;
  return value.toSorted((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

// Only accept compileDocs output. Never serialize the comparison object,
// a raw owner declaration, or extra properties on the input envelope.
export function buildBundle(payload, changes, stamp) {
  validateStamp(stamp);
  if (changes.blocked !== false || !Array.isArray(changes.publicChanges)
      || !Array.isArray(changes.privateChanges) || changes.privateChanges.some(change => change.blocked)) {
    throw new Error('Missing or blocked change review');
  }
  const ids = new Set(payload.operations.map(row => row.id));
  const history = changes.publicChanges.map(({ id, kinds, migration }) => {
    if (!ids.has(id) || !kinds.length || (migration !== undefined && !payload.guides.some(g => g.id === migration))) {
      throw new Error('Excluded change reference');
    }
    return { id, kinds: kinds.toSorted(), migration };
  });
  const files = {};
  const hashes = {};
  for (const name of components) {
    const path = name + '.json';
    files[path] = Buffer.from(canonical(ordered(name, name === 'changes' ? history : payload[name])));
    hashes[path] = sha256(files[path]);
  }
  const encoded = canonical({ ...stamp, files: hashes });
  return { manifest: JSON.parse(encoded), digest: sha256(encoded), files };
}
