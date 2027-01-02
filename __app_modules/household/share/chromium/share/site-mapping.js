// A site mapping: rules, never a script, that turn a page into something the station can play.
// The person writes it as text (README.md beside this file) and it is kept and exported as that text.

const FIELDS = ['site', 'play', 'title', 'cover', 'length', 'author'];
const SHOWN = { title: 'name', cover: 'cover', length: 'length', author: 'author' }; // field -> its name in the share address
const LIMIT = { address: 2048, text: 300, rules: 10, values: 20, mapping: 8192 };

const problem = (line, message) => Object.assign(new Error(`Line ${line}: ${message}`), { line });
const unquoted = text => /^(["'])(.*)\1$/s.exec(text)?.[2] ?? text;

/** The rows of a mapping: `key: value`, or `key:` with indented rows or `- choices` under it. */
function rows(text) {
  return text.split(/\r?\n/).map((raw, i) => {
    if (!raw.trim() || /^\s*#/.test(raw)) return null;
    const indent = raw.length - raw.trimStart().length;
    const body = raw.trim();
    if (body.startsWith('- ')) return { line: i + 1, indent, value: unquoted(body.slice(2).trim()) };
    const pair = /^([a-z][\w-]*):(?:\s+(.*))?$/i.exec(body);
    if (!pair) throw problem(i + 1, 'write it as “name: value”');
    return { line: i + 1, indent, key: pair[1], value: unquoted((pair[2] ?? '').trim()) };
  }).filter(Boolean);
}

/** `selector @attribute`, or a selector alone for its text. */
function readRule({ value, line }, checkSelector) {
  const [, selector, attribute = null] = /^(.*?)(?:\s*@([\w:-]+))?$/s.exec(value);
  if (!selector) throw problem(line, 'name what to read, such as “h1” or “video @src”');
  if (!checkSelector(selector)) throw problem(line, `“${selector}” is not a selector Chrome understands`);
  return { selector, attribute };
}

/**
 * The captured parts when the whole text fits, or null. Each place in the text is looked at once for each
 * part of the pattern, so no pattern is slow on any address, as a regular expression can be.
 */
function fit(parts, text) {
  const inPart = i => i < text.length && !/[/?#&]/.test(text[i]);
  // reach[p][i]: whether the pattern from part p on fits the text from place i on.
  const reach = Array.from({ length: parts.length + 1 }, () => new Array(text.length + 1).fill(false));
  reach[parts.length][text.length] = true;
  for (let p = parts.length - 1; p >= 0; p--) for (let i = text.length; i >= 0; i--) {
    const { any, name, literal } = parts[p], after = reach[p + 1];
    reach[p][i] = any ? after[i] || (i < text.length && reach[p][i + 1])
      : name ? inPart(i) && (after[i + 1] || reach[p][i + 1])
        : text.startsWith(literal, i) && after[i + literal.length];
  }
  if (!reach[0][0]) return null;
  const captures = {};
  let i = 0;
  for (const [p, { any, name, literal }] of parts.entries()) {
    const from = i;
    if (literal) { i += literal.length; continue; }
    if (name) i++;
    // A named part takes as much as it can; * as little.
    while (name ? inPart(i) && reach[p][i] : !reach[p + 1][i]) i++;
    if (name) captures[name] = text.slice(from, i);
  }
  return captures;
}

/** `photos.example.net/photos/{id}` as something to test an address with. `*` is anything; `{id}` one part of the address. */
function sitePattern({ value, line }) {
  const [, scheme, host, path] = /^(?:(https?):\/\/)?([^/?#]*)(.*)$/i.exec(value);
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) throw problem(line, 'start with the site’s address, such as photos.example.net/photos/{id}');
  if (/\}\{|\*[*{]/.test(path)) throw problem(line, 'put something between two parts, such as a /');
  const parts = path.split(/(\{\w+\}|\*)/).filter(Boolean)
    .map(part => (part === '*' ? { any: true } : /^\{\w+\}$/.test(part) ? { name: part.slice(1, -1) } : { literal: part }));
  return {
    host: host.toLowerCase(), scheme: scheme?.toLowerCase() ?? 'https', names: parts.flatMap(part => part.name ?? []),
    // An address's ? and # parts count only when the pattern mentions them.
    whole: /[?#]/.test(path), parts: parts.length ? parts : [{ any: true }],
  };
}

const namesIn = template => [...template.matchAll(/\{(\w+)\}/g)].map(match => match[1]);

/**
 * Reads one mapping. Throws an Error with the `line` to look at.
 * `checkSelector` is the browser's own opinion of a selector, where there is one to ask.
 */
export function parseMapping(text, checkSelector = () => true) {
  if (text.length > LIMIT.mapping) throw problem(1, 'it is too long');
  const found = { read: {} };
  let field = null, value = null;
  for (const row of rows(text)) {
    if (!row.indent && row.key) {
      field = row.key;
      value = null;
      if (field !== 'read' && !FIELDS.includes(field)) throw problem(row.line, `“${field}” is not one of site, read, play, title, cover, length, author`);
      if (field === 'read' ? found.readAt : found[field]) throw problem(row.line, `“${field}” is here twice`);
      if (field === 'read') { found.readAt = row.line; if (row.value) throw problem(row.line, 'put each value to read on its own indented line'); } else found[field] = row.value ? [row] : [];
    } else if (field === 'read' && row.key) {
      if (found.read[row.key]) throw problem(row.line, `“${row.key}” is here twice`);
      if (row.key === 'page') throw problem(row.line, '“page” is always the page’s own address');
      found.read[row.key] = row.value ? [row] : [];
      value = row.key;
    } else if (!row.key && field) {
      const list = field === 'read' ? found.read[value] : found[field];
      if (!list) throw problem(row.line, 'name the value first');
      list.push(row);
    } else throw problem(row.line, 'this does not belong to anything above it');
  }
  if (found.site?.length !== 1 || !found.site[0].value) throw problem(1, 'say which site it is for, such as “site: photos.example.net/photos/{id}”');
  if (!found.play?.length) throw problem(text.trimEnd().split('\n').length + 1, 'add what to play, such as “play: url:{page}”');
  const site = sitePattern(found.site[0]);
  const read = Object.fromEntries(Object.entries(found.read).map(([name, rules]) => {
    if (!rules.length || rules.length > LIMIT.rules) throw problem(found.readAt, `give “${name}” between 1 and ${LIMIT.rules} places to read it from`);
    if (site.names.includes(name)) throw problem(rules[0].line, `“${name}” is already a part of the address`);
    return [name, rules.map(rule => readRule(rule, checkSelector))];
  }));
  if (Object.keys(read).length > LIMIT.values) throw problem(found.readAt, `read ${LIMIT.values} values at most`);
  const known = ['page', ...site.names, ...Object.keys(read)];
  const templates = {};
  for (const name of FIELDS.slice(1)) {
    templates[name] = (found[name] ?? []).map(row => {
      const unknown = namesIn(row.value).find(used => !known.includes(used));
      if (unknown) throw problem(row.line, `nothing is called “${unknown}”. You can use ${known.map(name => `{${name}}`).join(', ')}`);
      if (name === 'play' && !/^[a-z][a-z0-9-]*:./i.test(row.value)) throw problem(row.line, 'start with what plays it, such as immich:{id} or url:{file}');
      return row.value;
    });
    if (templates[name].length > (name === 'play' ? 5 : LIMIT.rules)) throw problem(found[name][0].line, 'that is too many choices');
  }
  return { site: found.site[0].value, pattern: site, read, ...templates };
}

const decoded = part => { try { return decodeURIComponent(part); } catch { return part; } };

/** The parts of the address, when this mapping is for it; otherwise null. */
export function matchSite({ pattern }, address) {
  let url;
  try { url = new URL(address); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.host !== pattern.host || address.length > LIMIT.address) return null;
  const captures = fit(pattern.parts, url.pathname + (pattern.whole ? url.search + url.hash : ''));
  return captures && { page: address, ...Object.fromEntries(Object.entries(captures).map(([name, part]) => [name, decoded(part)])) };
}

/** Chrome's name for the access a mapping needs to read its site. */
export const siteAccess = ({ pattern }) => ({ origins: [`${pattern.scheme}://${pattern.host.replace(/:\d+$/, '')}/*`] });

/** The pages a mapping is for, as Chrome's match pattern. It can name no port and no # part, so it may take in a page too many. */
export function sitePages({ pattern }) {
  const path = pattern.parts.map(part => part.literal ?? '*').join('').replace(/#.*/, '');
  return `*://${pattern.host.replace(/:\d+$/, '')}${path.startsWith('/') ? '' : '/'}${path}*`.replace(/\*{2,}$/, '*');
}

/**
 * Runs inside the page, so it is whole in itself. For each value, the first choice that finds something:
 * `{ value, rule }`. `several` says the choice found more than one recording and cannot tell which is meant.
 */
export function readPage(read) {
  const owner = element => element.closest('video, audio') ?? (element.localName === 'meta' ? document.head : element);
  return Object.fromEntries(Object.entries(read).map(([name, rules]) => {
    for (const [rule, { selector, attribute }] of rules.entries()) {
      let elements = [];
      try { elements = [...document.querySelectorAll(selector)].slice(0, 50); } catch { /* not a selector here */ }
      const hits = elements.map(element => ({ element, value: (attribute ? element.getAttribute(attribute) : element.textContent)?.replace(/\s+/g, ' ').trim().slice(0, 2048) })).filter(hit => hit.value);
      if (!hits.length) continue;
      const others = hits.filter(hit => hit.value !== hits[0].value && owner(hit.element) !== owner(hits[0].element));
      return [name, { value: hits[0].value, rule, several: others.length > 0 }];
    }
    return [name, null];
  }));
}

/** A template with its values in, or null when one is missing. `ambiguous` values count as missing. */
function filled(template, values, unusable = () => false) {
  if (namesIn(template).some(name => !values[name] || unusable(name))) return null;
  return template.replace(/\{(\w+)\}/g, (_, name) => values[name]);
}
const webAddress = (value, base) => {
  try {
    const url = new URL(value, base);
    return /^https?:$/.test(url.protocol) && url.href.length <= LIMIT.address ? url.href : null;
  } catch { return null; }
};
function contentId(id, base) {
  if (/^url:/i.test(id)) { const address = webAddress(id.slice(4), base); return address && 'url:' + address; }
  return id.length <= LIMIT.address && /^[a-z][a-z0-9-]*:\S+$/i.test(id) ? id : null;
}

/**
 * What a mapping makes of a page. `found` is what readPage answered, or null where the page was not open to read
 * (a right-clicked link): a rule that needed it is then left out and not called a failure.
 * Each of `play`, `title`… in `steps` says which choice was used, for “Test on this page”.
 */
export function applyMapping(mapping, address, found) {
  const parts = matchSite(mapping, address);
  if (!parts) return null;
  const values = { ...parts, ...Object.fromEntries(Object.entries(found ?? {}).filter(([, hit]) => hit).map(([name, hit]) => [name, hit.value])) };
  const unread = template => !found && namesIn(template).some(name => name in mapping.read);
  const missed = [];
  const steps = {};
  const plays = mapping.play.map(template => {
    const text = filled(template, values, name => found?.[name]?.several);
    return text && contentId(text, address);
  });
  const play = plays.filter(Boolean);
  // One choice of several is enough: a site may keep films in one place and songs in another.
  if (!play.length && !mapping.play.every(unread)) missed.push('play');
  steps.play = { value: play[0] ?? null, rule: plays.findIndex(Boolean) };
  const share = { url: address, play, missed };
  for (const [field, name] of Object.entries(SHOWN)) {
    const answers = mapping[field].map(template => {
      const text = filled(template, values);
      return field === 'cover' ? text && webAddress(text, address) : text?.replace(/\s+/g, ' ').trim().slice(0, LIMIT.text) || null;
    });
    if (!answers.length) continue;
    const rule = answers.findIndex(Boolean);
    steps[field] = { value: answers[rule] ?? null, rule };
    if (rule >= 0) share[name] = answers[rule];
    else if (!mapping[field].every(unread)) missed.push(field);
  }
  return { share, steps };
}

export const KEY = 'sites';
/** Every mapping kept, as text. One that no longer reads is kept too, so the person can mend it. */
export async function savedSites(browser) {
  const list = (await browser.storage.local.get(KEY))[KEY];
  return Array.isArray(list) ? list.filter(text => typeof text === 'string') : [];
}
export const saveSites = (browser, list) => browser.storage.local.set({ [KEY]: list });
export const parsed = text => { try { return parseMapping(text); } catch { return null; } };

/** Where the person's own mappings apply, as Chrome's match patterns. */
export const taughtPages = async browser => (await savedSites(browser)).map(parsed).filter(Boolean).map(sitePages);

/** Mappings in one file are separated by a line of dashes. */
export const joinSites = list => list.map(text => text.trim() + '\n').join('---\n');
export const splitSites = file => file.split(/^---+\s*$/m).map(text => text.trim()).filter(Boolean);

/** Reads the page in a tab. Null when Chrome does not allow it or the page does not answer. */
export async function readTab(browser, tabId, mapping) {
  if (!Object.keys(mapping.read).length) return {};
  let timer;
  const late = new Promise(done => { timer = setTimeout(done, 1500, null); });
  try {
    return await Promise.race([late, browser.scripting.executeScript({ target: { tabId }, func: readPage, args: [mapping.read] }).then(([answer]) => answer?.result ?? null)]);
  } catch { return null; } finally { clearTimeout(timer); }
}

/** What the person's own mapping makes of an address: more fields for the share, or none. `tabId` is the tab that shows it. */
export async function mapped(browser, url, tabId = null) {
  for (const text of await savedSites(browser)) {
    const mapping = parsed(text);
    if (!mapping || !matchSite(mapping, url)) continue;
    const found = tabId === null ? null : await readTab(browser, tabId, mapping) ?? {};
    return applyMapping(mapping, url, found).share;
  }
  return {};
}
