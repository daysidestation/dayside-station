import { describe, expect, it } from 'vitest';
import { buildAtlas, importStories, memoryFile, readStory, volumeYears, mentionsOf } from './archive.mjs';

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
