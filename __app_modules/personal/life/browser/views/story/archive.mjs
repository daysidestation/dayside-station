// LifeArchive is read only from explicitly selected local files. Never fetch a
// linked source from a document, or turn a name in an index into a network URL.
import { parse, stringify } from 'yaml';

const str = value => ['string', 'number'].includes(typeof value) ? String(value).trim() : '';
const list = value => value == null ? [] : Array.isArray(value) ? value : [value];
const label = value => str(value).replace(/[-_]+/g, ' ').replace(/(^| )\p{L}/gu, c => c.toUpperCase());
const datesOf = item => str(item.dates) || str(item.date)
  || [str(item.from), str(item.to)].filter(Boolean).join('..');
const nameOf = item => str(item?.name) || str(item?.person) || str(item?.place) || str(item?.title) || str(item);
const cleanKey = s => s.toLowerCase().replace(/[\s_]+/g, '-');
const yaml = source => parse(source, { schema: 'core', strict: true, maxAliasCount: 0 });

const sections = [
  ['parts', 'Parts'], ['milestones', 'Milestones'], ['cutaways', 'Stories'], ['threads', 'Threads'],
  ['cast', 'People'], ['places', 'Places'], ['beats', 'Events'], ['trips', 'Trips'], ['projects', 'Projects'],
  ['jobs', 'Career'], ['open_questions', 'Open questions'],
];

function entry(item, kind) {
  return {
    title: str(item) || str(item?.title) || str(item?.event) || str(item?.question) || label(nameOf(item)),
    text: [item?.line, item?.what, item?.opened, item?.state_at_end, item?.summary].map(str).filter(Boolean).join(' '),
    date: item && typeof item === 'object' ? datesOf(item) : '',
    source: str(item?.source),
    people: [...list(item?.who), ...(kind === 'cast' ? [item] : [])]
      .map(person => str(person?.person) || nameOf(person)).map(cleanKey),
    place: cleanKey(str(item?.place)),
    thread: cleanKey(str(item?.arc) || str(item?.thread) || str(item?.key)),
    quote: list(item?.quote).map(str).filter(Boolean),
  };
}

function subjectsOf(data, path, title) {
  const byKey = new Map();
  function add(type, name, alias = name) {
    if (!name) return;
    const key = type + '/' + cleanKey(alias);
    if (!byKey.has(key)) byKey.set(key, { key, name, type });
  }
  const stem = path.split('/').pop().replace(/\.(?:ya?ml|md)$/i, '');
  const folders = { people: 'People', trips: 'Trips', projects: 'Projects', career: 'Career', arcs: 'Threads' };
  for (const [key, type] of Object.entries(folders)) {
    if (path.split('/').includes(key)) add(type, title, stem);
  }
  if (!byKey.size && str(data.name) && (data.aliases || data.role || data.relationship)) add('People', title, stem);
  for (const item of [...list(data.cast), ...list(data.people), ...list(data.cutaways).flatMap(row => list(row?.who))]) {
    add('People', str(item?.name) || label(nameOf(item)), str(item?.person) || nameOf(item));
  }
  for (const item of [...list(data.places), ...list(data.parts).map(p => p?.place)]) add('Places', nameOf(item));
  for (const item of [...list(data.threads), ...list(data.arcs)]) add('Threads', nameOf(item), str(item?.arc) || nameOf(item));
  for (const item of list(data.themes)) add('Themes', label(nameOf(item)));
  for (const [key, type] of [['projects', 'Projects'], ['trips', 'Trips'], ['jobs', 'Career']]) {
    for (const item of list(data[key])) add(type, nameOf(item));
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
  const groups = sections.map(([key, name]) => ({
    name, entries: list(data[key]).map(item => entry(item, key)).filter(row => row.title || row.text),
  })).filter(group => group.entries.length);
  if (!prose && !groups.length) {
    const entries = Object.entries(data).filter(([key, value]) =>
      !['title', 'name', 'date', 'dates', 'summary'].includes(key) && str(value))
      .map(([key, value]) => ({ title: label(key), text: str(value), quote: [], people: [] }));
    if (entries.length) groups.push({ name: 'Details', entries });
  }
  const years = list(data.years).filter(item => /^\d{4}$/.test(str(item?.year)) && str(item?.file)).map(item => ({
    year: str(item.year), file: str(item.file), weeks: Array.isArray(item.weeks) ? item.weeks : null,
  }));
  return {
    path, title, years, dates: datesOf(data), subtitle: str(data.subtitle) || str(data.summary), sections: groups,
    subjects: subjectsOf(data, path, title), markdown, original: text, narrative: str(data.narrative),
  };
}

export function buildAtlas(stories) {
  const index = new Map();
  for (const story of stories) {
    for (const subject of story.subjects) {
      if (!index.has(subject.key)) index.set(subject.key, { ...subject, stories: [] });
      index.get(subject.key).stories.push(story);
    }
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
  const names = field => field.split(',').map(name => name.trim()).filter(Boolean);
  const header = stringify({
    title: draft.title.trim(), date: draft.date || undefined, people: names(draft.people),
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
  const id = subject.key.slice(subject.type.length + 1);
  return story.sections.flatMap(section => section.entries.filter(row => {
    if (subject.type === 'People') return row.people.includes(id);
    if (subject.type === 'Places') return row.place === id;
    if (subject.type === 'Threads') return row.thread === id;
    return false;
  }));
}
