// LifeArchive is read only from explicitly selected local files. Never fetch a
// linked source from a document, or turn a name in an index into a network URL.
import { parse, stringify } from 'yaml';

const str = value => ['string', 'number'].includes(typeof value) ? String(value).trim() : '';
const plain = value => typeof value === 'string' ? value.trim() : '';
const list = value => value == null ? [] : Array.isArray(value) ? value : [value];
const label = value => str(value).replace(/[-_]+/g, ' ').replace(/(^| )\p{L}/gu, c => c.toUpperCase());
function datesOf(item) {
  const range = item.date_range;
  const start = str(item.date) || str(item.startDate) || str(item.from) || str(item.start)
    || str(range?.start ?? range?.from ?? range?.[0]);
  const end = str(item.endDate) || str(item.to) || str(item.end) || str(range?.end ?? range?.to ?? range?.[1]);
  return str(item.dates) || str(range) || (start && end && start !== end ? start + '..' + end : start || end);
}
const nameOf = item => str(item?.name) || str(item?.title) || str(item?.person) || str(item?.place) || str(item)
  || label(item?.arc || item?.project || item?.trip || item?.company || item?.key);
const cleanKey = s => s.toLowerCase().replace(/[\s_]+/g, '-');
const yaml = source => parse(source, { schema: 'core', strict: true, maxAliasCount: 0 });

const storyKinds = new Set(['daily', 'weekly', 'year', 'volume', 'memory', 'milestone', 'thread']);
const embedded = new Map([['memory', 'Stories'], ['milestone', 'Milestones'], ['thread', 'Threads']]);

const folders = new Map([
  ['people', 'People'], ['arcs', 'Threads'], ['places', 'Places'], ['themes', 'Themes'],
  ['projects', 'Projects'], ['career', 'Career'], ['trips', 'Trips'],
]);
export const referenceTypes = Object.freeze([...folders.values()]);

export function referenceKey(type, name) {
  if (!referenceTypes.includes(type)) return '';
  const id = cleanKey(plain(name).normalize('NFC'));
  if (!/[\p{L}\p{N}]/u.test(id) || /[:/\\?#]/.test(id) || id.includes('..')) return '';
  return type + '/' + id;
}

function localSubject(item) {
  const type = item?.type;
  const name = plain(item?.name);
  const raw = plain(item?.key);
  if (!name || !referenceTypes.includes(type) || !raw.startsWith(type + '/')) return;
  const key = referenceKey(type, raw.slice(type.length + 1));
  if (key) return { type, key, name };
}

function relatedSubjects(items, reference) {
  const links = new Map();
  for (const item of list(items)) {
    const link = localSubject(item);
    if (link && link.key !== reference?.key) links.set(link.key, link);
  }
  return [...links.values()];
}

function referenceOf(data, path, title) {
  if (data.storyReference != null) return localSubject(data.storyReference);
  const parts = path.split('/');
  const stem = parts.pop().replace(/(?:\.index)?\.(?:ya?ml|md)$/i, '');
  const index = parts.findIndex(folder => folders.has(folder.toLowerCase()));
  if (index < 0 || parts.slice(0, index).some(folder => /^vol(?:ume)?\s*[1-9]/i.test(folder))) return;
  const type = folders.get(parts[index].toLowerCase());
  const annual = type === 'People' && /^\d{4}$/.test(stem);
  // In people/group/person/2024.yml the year identifies an edition of a person.
  const person = (index < parts.length - 1 && parts.at(-1)) || plain(data.name) || plain(data.person);
  const explicit = plain(data.key);
  const id = (explicit.startsWith(type + '/') ? explicit.slice(type.length + 1) : explicit) || (annual ? person : stem);
  const key = referenceKey(type, id);
  if (!key || (annual && /^\d{4}$/.test(id))) return;
  const name = plain(data.name) || plain(data.title) || plain(data.person) || plain(data.place)
    || (annual ? label(id) : title);
  return { type, key, name };
}

function storyMetadata(data, path) {
  const stem = path.split('/').pop().replace(/\.(?:md|ya?ml)$/i, '');
  const day = /^\d{4}-\d\d-\d\d$/.test(stem) ? stem : str(data.day);
  const year = /^\d{4}$/.test(stem) ? stem : str(data.year);
  let kind = (plain(data.storyKind) || plain(data.kind)).toLowerCase();
  if (!storyKinds.has(kind)) {
    if (data.volume != null || data.years || data.parts || /^vol(?:ume)?\b.*\.index$/i.test(stem)) kind = 'volume';
    else if (data.week != null || /^Week-/i.test(stem)) kind = 'weekly';
    else if (/^\d{4}-\d\d-\d\d$/.test(day)) kind = 'daily';
    else if (data.milestone || /(?:^|\/)milestones\//i.test(path)) kind = 'milestone';
    else if (data.thread || data.arc || /(?:^|\/)(?:threads|arcs)\//i.test(path)) kind = 'thread';
    else if (/^\d{4}$/.test(year)) kind = 'year';
    else if (data.cutaways || data.stories || data.milestones || data.threads) kind = 'volume';
    else kind = 'memory';
  }
  const dates = datesOf(data) || (kind === 'daily' ? day : kind === 'year' ? year : '');
  return { kind, dates };
}

// A reference identifies something the user selected. Do not carry the source
// object or a URL into a portable copy, even if an imported index supplied it.
function sourceReferences(sources) {
  if (!Array.isArray(sources)) return [];
  return sources.flatMap(item => {
    const label = plain(item?.label);
    if (!label) return [];
    const ref = { label };
    const path = plain(item.path);
    if (path && !/^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(path) && !path.includes('\\') && !path.split('/').includes('..')) {
      ref.path = path;
    }
    const date = plain(item.date);
    const kind = plain(item.kind);
    if (date) ref.date = date;
    if (kind) ref.kind = kind;
    return [ref];
  });
}

const sections = [
  ['parts', 'Parts'], ['milestones', 'Milestones'], ['cutaways', 'Stories'], ['threads', 'Threads'],
  ['cast', 'People'], ['places', 'Places'], ['beats', 'Events'], ['trips', 'Trips'], ['projects', 'Projects'],
  ['jobs', 'Career'], ['open_questions', 'Open questions'],
];

// A volume's short accounts can cite a yearly thread key. Resolve it
// inside that volume only. An explicit null arc keeps a thread local.
function threadIndex(threads) {
  const index = new Map();
  for (const thread of list(threads)) {
    const arc = thread?.arc === null ? '' : cleanKey(str(thread?.arc) || str(thread?.key) || nameOf(thread));
    for (const key of [thread?.key, ...list(thread?.yearly_keys)]) {
      const id = cleanKey(str(key));
      if (id) index.set(id, index.has(id) && index.get(id) !== arc ? '' : arc);
    }
  }
  return index;
}

function entry(item, kind, threads) {
  const key = cleanKey(str(item?.thread) || (kind === 'threads' ? str(item?.key) || nameOf(item) : ''));
  return {
    title: str(item) || str(item?.title) || str(item?.event) || str(item?.question) || label(nameOf(item)),
    text: [item?.line, item?.what, item?.opened, item?.state_at_end, item?.summary].map(str).filter(Boolean).join(' '),
    date: item && typeof item === 'object' ? datesOf(item) : '',
    source: str(item?.source),
    people: [...list(item?.who), ...(kind === 'cast' ? [item] : [])]
      .map(person => str(person?.key) || str(person?.person) || nameOf(person)).map(cleanKey),
    place: cleanKey(str(item?.place) || (kind === 'places' ? str(item?.key) || nameOf(item) : '')),
    thread: cleanKey(str(item?.arc)) || (threads.get(key) ?? key),
    quote: list(item?.quote).map(str).filter(Boolean),
  };
}

function subjectsOf(data, path, title, reference, related) {
  const links = reference ? [reference, ...related] : related;
  const byKey = new Map(links.map(item => [item.key, item]));
  const linkedNames = new Set(links.map(item => referenceKey(item.type, item.name)));
  function add(type, name, alias = name) {
    const key = referenceKey(type, alias);
    if (name && key && !byKey.has(key) && !linkedNames.has(key)) byKey.set(key, { key, name, type });
  }
  const stem = path.split('/').pop().replace(/\.(?:ya?ml|md)$/i, '');
  if (!reference && str(data.name) && (data.aliases || data.role || data.relationship)) add('People', title, str(data.key) || stem);
  for (const item of [...list(data.cast), ...list(data.people), ...list(data.cutaways).flatMap(row => list(row?.who))]) {
    add('People', str(item?.name) || label(nameOf(item)), str(item?.key) || str(item?.person) || nameOf(item));
  }
  for (const item of [...list(data.places), ...list(data.parts).map(p => p?.place)]) {
    add('Places', nameOf(item), str(item?.key) || nameOf(item));
  }
  for (const item of [...list(data.threads), ...list(data.arcs)]) {
    if (item?.arc === null) continue;
    add('Threads', nameOf(item), str(item?.arc) || str(item?.key) || nameOf(item));
  }
  for (const item of list(data.themes)) add('Themes', label(nameOf(item)), str(item?.key) || nameOf(item));
  for (const [key, type] of [['projects', 'Projects'], ['trips', 'Trips'], ['jobs', 'Career']]) {
    for (const item of list(data[key])) add(type, nameOf(item), str(item?.key) || nameOf(item));
  }
  return [...byKey.values()];
}

export function readStory(path, source) {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!text) throw new Error('Empty file');
  const prose = /\.md$/i.test(path);
  const front = prose && text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  const data = prose ? (front ? yaml(front[1]) : {}) : yaml(text);
  if (!data || typeof data !== 'object') throw new Error('Missing archive data');
  const markdown = prose ? text.slice(front ? front[0].length : 0).trim() : '';
  const title = str(data.volume) || str(data.title) || str(data.name) || str(data.project) || str(data.trip) || str(markdown.match(/^#\s+(.+)$/m)?.[1])
    || label(path.split('/').pop().replace(/(?:\.index)?\.(?:md|ya?ml)$/i, ''));
  const reference = referenceOf(data, path, title);
  const related = relatedSubjects(data.storySubjects, reference);
  const summary = { People: data.at_a_glance, Threads: data.why_it_matters, Projects: data.notes }[reference?.type];
  const archive = data.stories ? { ...data, cutaways: [...list(data.cutaways), ...list(data.stories)] } : data;
  const threads = threadIndex(archive.threads);
  const groups = sections.map(([key, name]) => ({
    name, entries: list(archive[key]).map(item => entry(item, key, threads)).filter(row => row.title || row.text),
  })).filter(group => group.entries.length);
  if (!prose && !groups.length) {
    const entries = Object.entries(data).filter(([key, value]) =>
      !['title', 'name', 'date', 'dates', 'startDate', 'endDate', 'summary', 'storyKind', 'kind', 'reflection', 'sources'].includes(key) && str(value))
      .map(([key, value]) => ({ title: label(key), text: str(value), quote: [], people: [] }));
    if (entries.length) groups.push({ name: 'Details', entries });
  }
  const years = list(data.years).filter(item => /^\d{4}$/.test(str(item?.year)) && str(item?.file)).map(item => ({
    year: str(item.year), file: str(item.file), weeks: Array.isArray(item.weeks) ? item.weeks : null,
  }));
  return {
    path, title, years, ...storyMetadata(data, path), subtitle: str(data.subtitle) || str(data.summary) || plain(summary), sections: groups,
    ...(reference && { reference }), related,
    sources: sourceReferences(data.sources), reflection: plain(data.reflection),
    subjects: subjectsOf(archive, path, title, reference, related), markdown, original: text, narrative: str(data.narrative),
  };
}

/** Link to each selected document once, opening the relevant volume section. */
export function storyCollection(stories, kind) {
  const section = embedded.get(kind);
  const rows = new Map();
  for (const { path, title, dates, kind: type, sections, reference } of stories) {
    if (reference || rows.has(path)) continue;
    if (kind === type) rows.set(path, { path, title, dates });
    else if (type === 'volume' && section && sections?.some(group => group.name === section)) {
      rows.set(path, { path, title, dates, section });
    }
  }
  return [...rows.values()];
}

export function buildAtlas(stories) {
  // Resolve display names only after reading all references. Two different
  // people with the same name must not acquire each other's chapters.
  const references = new Map();
  const names = new Map();
  for (const { reference, path } of stories) {
    if (!reference) continue;
    const { key, type, name } = reference;
    const existing = references.get(key);
    if (!existing || !/\/\d{4}\.(?:ya?ml|md)$/i.test(path) || referenceKey(type, existing.name) === key) {
      references.set(key, reference);
    }
    const alias = referenceKey(type, name);
    if (alias) names.set(alias, names.has(alias) && names.get(alias) !== key ? null : key);
  }
  const index = new Map();
  for (const story of stories) {
    const seen = new Set();
    const linked = new Set(story.related?.map(item => item.key));
    for (const subject of story.subjects) {
      const byName = !linked.has(subject.key) && references.get(names.get(subject.key));
      const resolved = references.get(subject.key) || byName || subject;
      const { key } = resolved;
      if (!index.has(key)) index.set(key, { ...resolved, stories: [], aliases: [] });
      const row = index.get(key);
      if (!seen.has(key)) row.stories.push(story);
      seen.add(key);
    }
  }
  for (const [alias, key] of names) {
    if (key && !index.has(alias)) index.get(key)?.aliases.push(alias);
  }
  return [...index.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function importStories(files) {
  const stories = [];
  let remaining = 32 * 1024 * 1024;
  for (const file of files) {
    if (!/\.(?:md|ya?ml)$/i.test(file.name) || file.size > Math.min(remaining, 2 * 1024 * 1024)) continue;
    remaining -= file.size;
    try {
      stories.push(readStory(file.webkitRelativePath || file.name, await file.text()));
    } catch {
      // One unreadable or malformed document must not hide its siblings.
    }
  }
  // Folder pickers commonly return weekly notes and the long-form text
  // before the directory's volume index. Start at the table of contents.
  stories.sort((a, b) => Number(b.sections.length > 0) - Number(a.sections.length > 0));
  return { stories, skipped: files.length - stories.length };
}

export function memoryFile(draft) {
  const names = field => plain(field).split(',').map(name => name.trim()).filter(Boolean);
  const sources = sourceReferences(draft.sources);
  const reference = localSubject(draft.reference);
  const related = relatedSubjects(draft.related, reference);
  const header = stringify({
    title: draft.title.trim(), storyKind: storyKinds.has(draft.kind) ? draft.kind : 'memory',
    storyReference: reference, storySubjects: related.length ? related : undefined,
    date: plain(draft.date) || undefined, endDate: plain(draft.endDate) || undefined,
    sources: sources.length ? sources : undefined, reflection: plain(draft.reflection) || undefined,
    people: names(draft.people),
    places: names(draft.places), themes: names(draft.themes),
  });
  return `---\n${header}---\n\n${draft.body.trim()}\n`;
}

// A calendar year can belong to more than one volume. Resolve references
// against the chosen files only, respecting the index's inclusive week range.
export function volumeYears(story, library) {
  if (!story.years?.length) return [];
  const byPath = new Map(library.map(item => [item.path, item]));
  return story.years.flatMap(({ year, file, weeks }) => {
    const parts = story.path.split('/').slice(0, -1);
    for (const name of file.split('/')) {
      if (name === '..') parts.pop();
      else if (name && name !== '.') parts.push(name);
    }
    const annual = byPath.get(parts.join('/')) ?? byPath.get(year + '.md');
    const folder = parts.slice(0, -1).join('/');
    const weeklies = library.filter(item => {
      const match = item.path.match(/^(.*)\/Week-(\d+)(?:-|\.)/i);
      if (!match || match[1] !== folder) return false;
      return !weeks || (Number(match[2]) >= weeks[0] && Number(match[2]) <= weeks[1]);
    }).sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    return annual || weeklies.length ? [{ year, annual, weeklies }] : [];
  });
}

export function mentionsOf(story, subject) {
  const ids = [subject.key, ...(subject.aliases ?? [])].map(key => key.slice(subject.type.length + 1));
  return story.sections.flatMap(section => section.entries.filter(row => {
    if (subject.type === 'People') return row.people.some(person => ids.includes(person));
    if (subject.type === 'Places') return ids.includes(row.place);
    if (subject.type === 'Threads') return ids.includes(row.thread);
    return false;
  }));
}
