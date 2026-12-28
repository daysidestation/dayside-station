import { resolveReference } from './schema.mjs';

// Selected operations are snapshots of entries in the viewer's filtered
// catalog. The transport never accepts an independently supplied URL or method.
const selections = new WeakMap();
const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const allowedHeaders = new Set(['accept', 'if-match', 'if-none-match', 'if-modified-since', 'if-unmodified-since']);
const sensitive = /authorization|password|secret|token|credential|cookie|session|proof|biometric|assumption|(?:api|auth|device|access|refresh|service|client|private)[-_]?key/i;
const placeholder = /\{([A-Za-z0-9_.-]+)\}/g;
const invalid = () => new Error('Invalid Explorer request');

function resolveParameter(document, parameter) {
  const visited = new Set();
  while (parameter?.$ref) {
    const ref = parameter.$ref;
    if (visited.has(ref) || !ref.startsWith('#/components/parameters/')) throw invalid();
    visited.add(ref);
    const name = ref.slice('#/components/parameters/'.length).replaceAll('~1', '/').replaceAll('~0', '~');
    parameter = Object.hasOwn(document.components?.parameters ?? {}, name)
      ? document.components.parameters[name] : null;
  }
  if (!parameter || typeof parameter.name !== 'string') throw invalid();
  return parameter;
}

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export function selectOperation(openApi, path, method, variant) {
  const verb = String(method).toUpperCase();
  const buildReport = path === '/build.txt' && ['GET', 'HEAD'].includes(verb);
  if (!methods.has(verb) || typeof path !== 'string' || (!buildReport && !path.startsWith('/api/'))
      || /[%\\?#\s\x00-\x1f\x7f]/.test(path) || path.includes('//')
      || path.split('/').some(segment => segment === '.' || segment === '..')
      || /[{}*:]/.test(path.replace(placeholder, ''))) throw invalid();
  const item = Object.hasOwn(openApi?.paths ?? {}, path) ? openApi.paths[path] : null;
  const key = verb.toLowerCase();
  const entry = Object.hasOwn(item ?? {}, key) ? item[key] : null;
  if (!entry?.operationId) throw invalid();
  const variants = entry['x-dayside-iam']?.variants;
  if (buildReport && (entry.operationId !== 'platform.build.' + key || variant !== ''
      || variants?.['']?.access !== 'public' || variants[''].action !== null)) throw invalid();
  if (entry.requestBody) {
    const requestBody = resolveReference(openApi, entry.requestBody);
    if (!requestBody?.content?.['application/json'] || ['GET', 'HEAD'].includes(verb)) throw invalid();
  }

  const byName = new Map();
  for (const parameter of [...(item.parameters ?? []), ...(entry.parameters ?? [])]) {
    const resolved = resolveParameter(openApi, parameter);
    if (resolved.required && (sensitive.test(resolved.name) || !['path', 'query', 'header'].includes(resolved.in)
        || (resolved.in === 'header' && !allowedHeaders.has(resolved.name.toLowerCase())))) throw invalid();
    byName.set(`${resolved.in}:${resolved.name}`, resolved);
  }
  const parameters = [...byName.values()];
  for (const [, name] of path.matchAll(placeholder)) {
    if (!parameters.some(parameter => parameter.name === name && parameter.in === 'path')) throw invalid();
  }
  // A flat parameter form cannot safely distinguish identically named inputs.
  if (new Set(parameters.map(parameter => parameter.name)).size !== parameters.length) throw invalid();
  if (variant !== undefined && !Object.hasOwn(variants ?? {}, variant)) throw invalid();
  if (variant === undefined && Object.keys(variants ?? {}).some(name => name !== '')) throw invalid();
  if (variant && variants[variant]?.selector?.value !== variant) throw invalid();
  const selected = freeze(structuredClone({ ...entry, path, method: verb, parameters, variant }));
  selections.set(selected, selected);
  return selected;
}

function scalar(value) {
  if (typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return String(value);
  throw invalid();
}

function encodeSegment(value) {
  const text = scalar(value);
  if (!text || text === '.' || text === '..' || /[%/\\\x00-\x1f\x7f]/.test(text)) throw invalid();
  return encodeURIComponent(text);
}

function prepare(operation, params = {}, body, redact = false) {
  const selected = selections.get(operation);
  if (!selected || !params || typeof params !== 'object' || Array.isArray(params)) throw invalid();
  const origin = globalThis.window?.location?.origin;
  if (!origin || !/^https?:\/\//.test(origin) || new URL(origin).origin !== origin) throw invalid();
  const variants = selected['x-dayside-iam']?.variants ?? {};
  const candidates = selected.variant === undefined ? Object.values(variants) : [variants[selected.variant]];
  if (candidates.some(candidate => candidate.selector) && !candidates.some(({ selector }) =>
    selector && (selector.in === 'body' ? body?.[selector.name] : params[selector.name]) === selector.value)) throw invalid();
  const parameters = new Map(selected.parameters.map(parameter => [parameter.name, parameter]));
  const headers = {};
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    const parameter = parameters.get(name);
    if (!parameter || sensitive.test(name) || value === undefined || value === null) throw invalid();
    if (parameter.in === 'header') {
      if (!allowedHeaders.has(name.toLowerCase())) throw invalid();
      const text = scalar(value);
      if (/[\x00-\x1f\x7f]/.test(text)) throw invalid();
      headers[name] = redact ? '[redacted]' : text;
    } else if (parameter.in === 'query') {
      if (parameter.style && parameter.style !== 'form') throw invalid();
      const values = (Array.isArray(value) ? value : [value]).map(scalar);
      if (parameter.explode === false) query.append(name, redact ? '[redacted]' : values.join(','));
      else for (const text of values) query.append(name, redact ? '[redacted]' : text);
    } else if (parameter.in !== 'path') throw invalid();
  }
  for (const parameter of selected.parameters) {
    if (parameter.required && !Object.hasOwn(params, parameter.name)) throw invalid();
  }
  const target = selected.path.replace(placeholder, (_, name) => {
    if (parameters.get(name)?.in !== 'path' || !Object.hasOwn(params, name)) throw invalid();
    const encoded = encodeSegment(params[name]);
    return redact ? 'REDACTED' : encoded;
  });
  const url = new URL(target, origin);
  if (url.origin !== origin || url.pathname !== target) throw invalid();
  url.search = query.toString();
  let serializedBody;
  if (body !== undefined) {
    if (['GET', 'HEAD'].includes(selected.method) || !selected.requestBody) throw invalid();
    serializedBody = redact ? JSON.stringify('[redacted]') : JSON.stringify(body);
    if (serializedBody === undefined) throw invalid();
    headers['Content-Type'] = 'application/json';
  }
  return { url: url.href, method: selected.method, headers, body: serializedBody };
}

function validCredential(value) {
  return typeof value === 'string' && value.length > 0 && !/[\s\x00-\x1f\x7f]/.test(value);
}

function redactResponse(value, credential) {
  if (!credential) return value;
  if (typeof value === 'string') return value.replaceAll(credential, '[redacted]');
  if (Array.isArray(value)) return value.map(item => redactResponse(item, credential));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) =>
      [redactResponse(key, credential), redactResponse(item, credential)]));
  }
  return value;
}

export async function sendExample({ operation, params, body, token, handle, signal }) {
  const request = prepare(operation, params, body);
  if ((token != null && !validCredential(token)) || (handle != null && !validCredential(handle))
      || (token != null && handle != null)) throw invalid();
  if (token != null) request.headers.Authorization = `Bearer ${token}`;
  if (handle != null) request.headers['X-Explorer-Assumption'] = handle;
  const start = performance.now();
  try {
    signal?.throwIfAborted();
    // Fetch supplies Origin/Fetch Metadata for the existing cross-site guard.
    const response = await fetch(request.url, {
      method: request.method, headers: request.headers, body: request.body, signal,
      redirect: 'error', credentials: token == null ? 'same-origin' : 'omit',
      mode: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer',
    });
    if (response.redirected || (response.status >= 300 && response.status < 400)) throw invalid();
    const headers = {};
    for (const name of ['content-type', 'x-request-id']) {
      const value = response.headers.get(name);
      if (value && ![token, handle].some(credential => credential && value.includes(credential))) headers[name] = value;
    }
    let result = null;
    if (response.ok) {
      const text = await response.text();
      if (text) {
        // Decode JSON escapes before redacting echoed credentials in values and keys.
        try { result = JSON.parse(text); }
        catch { result = text; }
        result = redactResponse(result, token ?? handle);
      }
    } else result = `HTTP ${response.status}`;
    signal?.throwIfAborted();
    return { status: response.status, headers, body: result, elapsedMs: performance.now() - start,
      requestId: headers['x-request-id'] ?? null };
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw new DOMException('Request cancelled', 'AbortError');
    throw new Error('Request failed');
  }
}

const shellQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";

export function copyCurl(operation, params, body) {
  const request = prepare(operation, params, body, true);
  const args = ['curl', '--request', request.method, '--url', shellQuote(request.url)];
  for (const [name, value] of Object.entries(request.headers)) args.push('--header', shellQuote(`${name}: ${value}`));
  if (request.body !== undefined) args.push('--data-raw', shellQuote(request.body));
  return args.join(' ');
}
