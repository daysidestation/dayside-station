import { describe, expect, it } from 'vitest';
import { buildAtlas, importStories, memoryFile, readStory, storyCollection, volumeYears, mentionsOf } from './archive.mjs';

const volume = `volume: School
subtitle: An illustrated history
dates: 2011-12-31..2013-01-10
narrative: Story.md
parts:
  - {title: First year, line: A winter term, dates: 2011-12-31..2012-06-01, place: Oslo}
milestones:
  - {date: 2012-02-29, event: School play}
threads:
  - {title: Travel, arc: journeys, opened: Called home, state_at_end: Took a trip}
cutaways:
  - title: Late again
    date: 2012-02-29
    who: [lee]
    quote: ['On my way']
    source: text message
cast:
  - {person: lee, line: Classmate}
places:
  - {place: Oslo, from: 2011-12}
themes: [curiosity]
open_questions: [What happened next?]`;
const file = (name, body) => ({ name, size: body.length, text: async () => body });

describe('Local LifeArchive reading', () => {
  it('keeps the date boundaries, anecdotes, uncertainty and original source of a volume', () => {
    const book = readStory('Vol.index.yaml', volume);
    expect(book.dates).toBe('2011-12-31..2013-01-10');
    expect(book.sections.find(s => s.name === 'Parts').entries[0]).toMatchObject({
      title: 'First year', text: 'A winter term', date: '2011-12-31..2012-06-01',
    });
    const scene = book.sections.find(s => s.name === 'Stories').entries[0];
    expect(scene).toMatchObject({ title: 'Late again', date: '2012-02-29', source: 'text message', quote: ['On my way'] });
    expect(book.sections.at(-1).entries[0].title).toContain('What happened next?');
    expect(book.narrative).toBe('Story.md');
  });

  it('indexes each subject once per story, links a Vol 0 person and keeps mentions from several volumes together', () => {
    const atlas = buildAtlas([
      readStory('Vol 0/people/lee.yml', 'name: Lee\nrole: Classmate'),
      readStory('Vol A.yaml', volume),
      readStory('Vol B.yaml', volume.replace('School', 'Summer')),
    ]);
    expect(atlas.find(a => a.name === 'Lee').stories.map(s => s.title)).toEqual(['Lee', 'School', 'Summer']);
    const person = atlas.find(a => a.name === 'Lee');
    expect(mentionsOf(person.stories[1], person).map(row => row.title)).toContain('Late again');
    expect(atlas.filter(a => a.type === 'Places')).toHaveLength(1);
    expect(atlas.map(a => a.name)).toEqual(expect.arrayContaining(['Curiosity', 'Travel', 'Oslo']));
  });

  it('resolves a shared year across volume boundaries and selects only weeks in this volume', () => {
    const book = readStory('Folder/Two/Two.index.yaml', 'years: [{year: 2020, file: ../One/2020/2020.md, weeks: [3, 50]}]');
    const entries = ['2020.md', 'Week-2-Feb.md', 'Week-4-Feb.md', 'Week-10-Mar.md', 'Week-51-Dec.md']
      .map(name => readStory('Folder/One/2020/' + name, '# ' + name));
    expect(volumeYears(book, entries)).toEqual([{ year: '2020', annual: entries[0], weeklies: [entries[2], entries[3]] }]);
  });

  it('exports a portable, round-trip memory with user punctuation, body formatting and subjects intact', () => {
    const draft = { title: 'A: morning #2', date: '2024-02-29', people: 'Robin, Sunny', places: 'Garden', themes: 'Music', body: 'Two paragraphs.\n\n**Safe** #2' };
    const copy = readStory('memory.md', memoryFile(draft));
    expect(copy).toMatchObject({ title: draft.title, dates: draft.date, markdown: draft.body });
    expect(buildAtlas([copy]).map(a => a.name)).toEqual(expect.arrayContaining(['Sunny', 'Robin', 'Garden', 'Music']));
  });

  it.each([
    ['Notes/2024-02-29.md', '# Last day of February', 'daily', '2024-02-29'],
    ['2024/Week-9-Feb.md', '# Week nine', 'weekly', ''],
    ['2024/2024.md', '# Highlights', 'year', '2024'],
    ['Year.yaml', 'year: 2023', 'year', '2023'],
    ['Day.yml', 'day: 2024-02-29', 'daily', '2024-02-29'],
    ['Week.yaml', 'week: 9\nyear: 2024\nfrom: 2024-02-26\nto: 2024-03-03', 'weekly', '2024-02-26..2024-03-03'],
    ['Two.index.yaml', 'years: [{year: 2020, file: 2020.md}]', 'volume', ''],
    ['Vol 0/arcs/travel.yaml', 'title: Travel', 'thread', ''],
    ['Award.yaml', 'milestone: First prize', 'milestone', ''],
    ['2024.md', '---\nstoryKind: thread\n---\nTravel', 'thread', ''],
    ['Story.md', '---\nstoryKind: unknown\ndate: 2024-02-29\n---\nTravel', 'memory', '2024-02-29'],
  ])('classifies %s from archive metadata or its filename', (path, source, kind, dates) => {
    expect(readStory(path, source)).toMatchObject({ kind, dates, sources: [], reflection: '' });
  });

  it('retains a period, reflection and references when writing a collection without copying source contents', () => {
    const draft = {
      title: 'A week in February', kind: 'weekly', date: '2024-02-26', endDate: '2024-03-03',
      body: 'The first days of spring.', reflection: 'What changed?\n\nWe started walking.',
      sources: [
        { label: ' First walk ', path: 'Winter/First walk.md', date: '2024-02-26', kind: 'daily', original: 'RAW TEXT' },
        { label: 'Journal', date: '   ', body: 'RAW JOURNAL', data: { key: 'RAW DATA' } },
        { label: '', path: 'hidden.md' }, { label: 17 }, 'RAW STRING', null,
      ],
    };
    const copy = memoryFile(draft);
    expect(copy).not.toMatch(/RAW|hidden\.md/);
    expect(readStory('Recap.md', copy)).toMatchObject({
      kind: draft.kind, dates: '2024-02-26..2024-03-03', markdown: draft.body, reflection: draft.reflection,
      sources: [{ label: 'First walk', path: 'Winter/First walk.md', date: '2024-02-26', kind: 'daily' }, { label: 'Journal' }],
    });
    const oneDay = memoryFile({ ...draft, kind: 'milestone', endDate: draft.date });
    expect(readStory('2024.md', oneDay)).toMatchObject({ kind: 'milestone', dates: draft.date });
  });

  it('keeps unsafe source links inert and discards unknown fields in imported metadata', () => {
    const story = readStory('Note.yaml', `title: Note
reflection: {text: private}
sources:
  - {label: First, path: "https://example.test/file", original: private}
  - {label: Second, path: ../other.md, date: 100, kind: false}
  - {label: Third, path: /personal/story.md}
  - {label: Fourth, path: "file:///secret"}
  - {text: private}`);
    expect(story.reflection).toBe('');
    expect(story.sources).toEqual(['First', 'Second', 'Third', 'Fourth'].map(label => ({ label })));
  });

  it('collects each document or named volume section once, keeping the local file identity', () => {
    const book = readStory('School.index.yaml', volume);
    const standalone = readStory('Trip.md', '# Excursion');
    const library = [book, standalone, book, standalone];
    const row = { path: book.path, title: 'School', dates: book.dates };
    expect(storyCollection(library, 'volume')).toEqual([row]);
    expect(storyCollection(library, 'memory')).toEqual([
      { ...row, section: 'Stories' }, { path: 'Trip.md', title: 'Excursion', dates: '' },
    ]);
    expect(storyCollection(library, 'milestone')).toEqual([{ ...row, section: 'Milestones' }]);
    expect(storyCollection(library, 'thread')).toEqual([{ ...row, section: 'Threads' }]);
    expect(storyCollection(library, 'daily')).toEqual([]);
  });

  it('recognizes a partial archive with stories and cutaways as one section', () => {
    const partial = readStory('Home.yaml', 'cutaways: [Brook]\nstories: [{title: Meadow, who: [Robin]}]');
    expect(partial.sections[0].entries.map(item => item.title)).toEqual(['Brook', 'Meadow']);
    expect(storyCollection([partial], 'memory')).toEqual([{ path: 'Home.yaml', title: 'Home', section: 'Stories', dates: '' }]);
    expect(buildAtlas([partial])[0].name).toBe('Robin');
  });

  it('ignores unsupported, oversized, empty, aliasing and invalid files without losing good ones', async () => {
    const tooBig = { ...file('story.md', 'no'), size: 50_000_000, text: () => { throw new Error('Should not read'); } };
    const result = await importStories([
      tooBig, file('private.txt', 'not a story'), file('broken.yaml', '{hi'), file('empty.md', ''),
      file('aliases.yml', 'volume: &a Hello\nsubtitle: *a'), file('story.md', '# Actual story\nFirst line.'),
    ]);
    expect(result.skipped).toBe(5);
    expect(result.stories.map(s => s.title)).toEqual(['Actual story']);
  });
});
