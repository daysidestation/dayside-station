/**
 * Declare `persistPath: true` on every route a nested app route returns to, in
 * each screen config that does not say so yet (appReturnTargets in
 * screen-host's routePersistence.mjs). The host already keeps those paths when
 * the config is silent, and warns; after this step the config says it, and the
 * host's undeclared-path fallback can go.
 *
 * Text-level: each declaration is inserted as whole lines inside the `routes`
 * block, so every other byte (comments, flow lists, spacing) is kept. The
 * result must parse to exactly the original document with the declarations
 * added, or the file is left alone and reported `refused`.
 */
import YAML from 'yaml';
import { appReturnTargets } from '../../../../portable/routePersistence.mjs';

export const STEP_ID = '2026-12-16-declare-durable-routes';

const lineEnd = (text, offset) => {
  const newline = text.indexOf('\n', offset);
  return newline < 0 ? text.length : newline + 1;
};
const columnOf = (text, offset) => offset - (text.lastIndexOf('\n', offset - 1) + 1);
const scalarKey = (key) => (/^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(key) ? key : JSON.stringify(key));

/** Insert `persistPath: true` for `target` into `text`; null when it cannot be done as whole lines. */
function insertDeclaration(text, target) {
  const doc = YAML.parseDocument(text, { uniqueKeys: true });
  const routes = doc.get('routes', true);
  if (!YAML.isMap(routes) || routes.flow || !routes.items.length) return null;
  const pair = routes.items.find((item) => YAML.isScalar(item.key) && item.key.value === target);
  if (pair) {
    // An existing block-map route gains one line after its last key.
    const route = pair.value;
    if (!YAML.isMap(route) || route.flow || !route.items.length) return null;
    const first = route.items[0].key;
    const indent = ' '.repeat(columnOf(text, first.range[0]));
    const at = lineEnd(text, route.range[1] - 1);
    return `${text.slice(0, at)}${at > 0 && text[at - 1] !== '\n' ? '\n' : ''}${indent}persistPath: true\n${text.slice(at)}`;
  }
  const indent = ' '.repeat(columnOf(text, routes.items[0].key.range[0]));
  const at = lineEnd(text, routes.range[1] - 1);
  const lines = `${indent}${scalarKey(target)}:\n${indent}  persistPath: true\n`;
  return `${text.slice(0, at)}${at > 0 && text[at - 1] !== '\n' ? '\n' : ''}${lines}${text.slice(at)}`;
}

/**
 * The step: `{text, declared}` with the declarations added, `{text: null, declared: []}`
 * when the file needs none, or `{refused: reason}` when it cannot be edited safely.
 */
export function declareDurableRoutes(text) {
  let document;
  try {
    document = YAML.parse(text, { uniqueKeys: true });
  } catch {
    return { refused: 'unparsable' };
  }
  const routes = document?.routes;
  if (!routes || typeof routes !== 'object') return { text: null, declared: [] };
  const targets = appReturnTargets(routes).filter((target) => typeof routes[target]?.persistPath !== 'boolean');
  if (!targets.length) return { text: null, declared: [] };

  let out = text;
  const expected = structuredClone(document);
  for (const target of targets) {
    out = insertDeclaration(out, target);
    if (out == null) return { refused: 'routes-not-a-block-map' };
    expected.routes[target] = { ...(expected.routes[target] ?? {}), persistPath: true };
  }
  try {
    if (JSON.stringify(YAML.parse(out, { uniqueKeys: true })) !== JSON.stringify(expected)) return { refused: 'edit-did-not-verify' };
  } catch {
    return { refused: 'edit-did-not-verify' };
  }
  return { text: out, declared: targets };
}

export default { id: STEP_ID, rewriteScreen: declareDurableRoutes };
