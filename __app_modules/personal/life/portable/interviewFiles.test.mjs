import { describe, expect, it } from 'vitest';
import { interviewFile } from './interviewFiles.mjs';

describe('Stories and Volume Zero', () => {
  it('links a profile, a selected chapter and a volume index through Atlas without copying source text', () => {
    const reference = { type: 'People', key: 'People/lee', name: 'Lee' };
    const profile = interviewFile('write-story', { title: 'Lee', body: 'Classmate', reference });
    const chapter = interviewFile('write-story', {
      title: 'Walking home', kind: 'weekly', body: 'A long walk.\n\nWe took the scenic route.',
      date: '2024-02-23', endDate: '2024-02-29', reflection: 'Take more walks.',
      related: [reference], places: 'Bridge, Park', sources: [{ label: 'Calendar', text: 'private', path: '../private' }],
    });
    expect(chapter.markdown).not.toContain('private');
    const { stories, atlas } = interviewFile('read-story', { files: [
      { path: 'Lee.md', text: profile.markdown },
      { path: '2024/Week-9.md', text: chapter.markdown },
      { path: 'Vol 1.index.yaml', text: 'volume: School\ncast: [Lee]' },
    ] });
    expect(stories[0].reference).toEqual(reference);
    expect(stories[1]).toMatchObject({
      kind: 'weekly', dates: '2024-02-23..2024-02-29', related: [reference], sources: [{ label: 'Calendar' }],
      markdown: 'A long walk.\n\nWe took the scenic route.', reflection: 'Take more walks.',
    });
    expect(stories[2].kind).toBe('volume');
    expect(atlas.find(item => item.key === reference.key)).toMatchObject({
      ...reference, stories: ['Lee.md', '2024/Week-9.md', 'Vol 1.index.yaml'],
    });
    expect(atlas.find(item => item.key === 'Places/bridge').stories).toEqual(['2024/Week-9.md']);
    expect(interviewFile('read-story', chapter).stories[0]).toMatchObject({ path: 'story.md', title: 'Walking home' });
  });

  it('rejects missing text, ambiguous paths and invalid profile links', () => {
    const file = { path: 'story.md', text: 'Story' };
    for (const files of [[{ path: 'missing.md' }], [file, file], [{ ...file, path: '../outside.md' }]]) {
      expect(() => interviewFile('read-story', { files })).toThrow();
    }
    const story = { title: 'A memory', body: 'A moment in time.' };
    expect(() => interviewFile('write-story', { ...story, reference: { type: 'Places', key: 'People/lee', name: 'Lee' } })).toThrow();
    expect(() => interviewFile('write-story', { ...story, date: '2025-02-29' })).toThrow();
    expect(() => interviewFile('read-story', { markdown: '---\nprivate: [\n---\nBody' })).toThrow(/^Could not parse the supplied story$/);
  });
});

describe('Direction workbooks', () => {
  it('returns prompts and round-trips each entry’s revision history, with defaults for optional fields', () => {
    const module = 'projects';
    const { prompts, template } = interviewFile('read-book', { module });
    expect(prompts).toMatchObject({ subject: 'Project name', details: { area: 'Life area' } });
    expect(template).toMatchObject({ subject: '', stage: 'Planned', date: '', until: '' });
    const current = { date: '2026-06-10', subject: 'Orchard', stage: 'Active', body: 'One\n---\nTwo', area: 'Garden' };
    const earlier = { date: '2026-04-11', subject: 'Pears', until: '2026-08-01' };
    const second = { date: '2026-05-01', subject: 'Laundry' };
    const { markdown } = interviewFile('write-book', { module, entries: [[current, earlier], [second]] });
    const { entries } = interviewFile('read-book', { module, markdown });
    expect(entries).toEqual([[{ ...template, ...current }, { ...template, ...earlier }], [{ ...template, ...second }]]);
    expect(interviewFile('write-book', { module, entries })).toEqual({ markdown });
    expect(interviewFile('read-story', { markdown }).stories[0].dates).toBe(current.date);
    expect(() => interviewFile('read-book', { module: 'vision', markdown })).toThrow();
  });

  it('keeps invalid module names, stages, dates and histories out of the output', () => {
    expect(() => interviewFile('read-book', { module: 'constructor' })).toThrow();
    const entry = { date: '2026-06-03', subject: 'Walk to class' };
    for (const entries of [[], [[]], [[entry, { ...entry, stage: 'No' }]], [[{ ...entry, date: '2026-02-29' }]]]) {
      expect(() => interviewFile('write-book', { module: 'practices', entries })).toThrow();
    }
    expect(() => interviewFile('write-book', { module: 'experiments', entries: [[entry]] })).toThrow();
  });
});
