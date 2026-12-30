import { buildAtlas, localSubject, memoryFile, readStory, storyKinds } from './archive.mjs';
import { blankEntry, books, exportBook, importBook, validDate, workbookEntries } from './workbook.mjs';

const nonempty = value => typeof value === 'string' && !!value.trim();
const bytes = text => new TextEncoder().encode(text).length;
const MB = 1024 * 1024;

// Paths are labels for joining selected chapters to profiles. The only input
// is the text in this request, even when a volume index links to another file.
function readStories(input) {
  const files = input.files === undefined ? [{ path: input.path ?? 'story.md', text: input.markdown }] : input.files;
  if (!Array.isArray(files) || !files.length) throw new Error('Supply Markdown or a list of stories');
  const paths = new Set();
  let remaining = 32 * MB;
  const stories = files.map(file => {
    const { path, text } = file ?? {};
    if (!nonempty(path) || !/\.(?:md|ya?ml)$/i.test(path) || /[:\\]/.test(path)
      || path.split('/').some(part => !part || part === '.' || part === '..') || paths.has(path)) {
      throw new Error('Use distinct, relative Markdown or YAML paths');
    }
    paths.add(path);
    if (!nonempty(text)) throw new Error('Supply the text of each story');
    const size = bytes(text);
    if (size > 2 * MB || size > remaining) throw new Error('Stories must fit within 2 MB each and 32 MB in total');
    remaining -= size;
    try {
      const { original, ...story } = readStory(path, text);
      return story;
    } catch {
      // Parser diagnostics can contain a copy of private source material.
      throw new Error('Could not parse the supplied story');
    }
  });
  const atlas = buildAtlas(stories).map(({ stories: matches, ...subject }) => ({
    ...subject, stories: matches.map(story => story.path),
  }));
  return { stories, atlas };
}

function writeStory(draft) {
  if (!nonempty(draft.title) || !nonempty(draft.body)) throw new Error('Supply a story title and body');
  if (draft.kind !== undefined && !storyKinds.includes(draft.kind)) throw new Error('Unknown story kind');
  if (['people', 'places', 'themes', 'reflection'].some(key => draft[key] !== undefined && typeof draft[key] !== 'string')) {
    throw new Error('Use text for the reflection and comma-separated names for people, places and themes');
  }
  if ([draft.date, draft.endDate].some(date => date !== undefined && date !== '' && !validDate(date))
    || (draft.endDate && draft.date && draft.endDate < draft.date)) throw new Error('Invalid story dates');
  if ((draft.reference !== undefined && !localSubject(draft.reference))
    || (draft.related !== undefined && (!Array.isArray(draft.related) || !draft.related.every(localSubject)))) {
    throw new Error('Supply a Volume Zero type, name and local key for each profile');
  }
  if (draft.sources !== undefined && (!Array.isArray(draft.sources) || !draft.sources.every(item => nonempty(item?.label)))) {
    throw new Error('Supply a label for each source');
  }
  const markdown = memoryFile(draft);
  if (bytes(markdown) > 2 * MB) throw new Error('Story exceeds 2 MB');
  return { markdown };
}

/** Convert stdin data to portable documents and back without touching storage. */
export function interviewFile(kind, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Supply a JSON object');
  if (kind === 'read-story') return readStories(input);
  if (kind === 'write-story') return writeStory(input);
  if (kind !== 'read-book' && kind !== 'write-book') throw new Error('Unknown file operation');

  const { module, markdown } = input;
  if (typeof module !== 'string' || !Object.hasOwn(books, module)) throw new Error('Unknown workbook module');
  if (kind === 'read-book') {
    const prompts = structuredClone(books[module]);
    const template = { date: '', ...blankEntry(prompts) };
    if (markdown === undefined) return { module, prompts, template, entries: [] };
    if (!nonempty(markdown) || bytes(markdown) > 16 * MB) throw new Error('Supply workbook Markdown up to 16 MB');
    try {
      return { module, prompts, template, entries: importBook(module, markdown) };
    } catch {
      throw new Error('Invalid workbook for this module');
    }
  }
  const entries = workbookEntries(module, input.entries, { fillBlanks: true });
  const date = entries.reduce((latest, [row]) => row.date > latest ? row.date : latest, '');
  const content = exportBook(module, entries, date);
  if (bytes(content) > 16 * MB) throw new Error('Workbook exceeds 16 MB');
  return { markdown: content };
}
