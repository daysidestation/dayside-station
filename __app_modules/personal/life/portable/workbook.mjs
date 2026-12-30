import { parse, stringify } from 'yaml';

export const books = {
  portrait: {
    title: 'Portrait', noun: 'portrait',
    subject: 'What would you call this chapter of your life?',
    details: { roles: 'Roles', interests: 'Interests' },
    body: 'Who are you these days?',
    hint: 'Describe an ordinary day. Who do you spend it with?',
    action: 'What part of yourself are you just getting to know?',
    context: ['purpose', 'values', 'qualities'],
  },
  patterns: {
    title: 'Patterns', noun: 'pattern',
    subject: 'What keeps happening?',
    body: 'When did you last notice it?',
    hint: 'Describe one instance and another time things went differently.',
    action: 'What could explain the difference?',
    context: ['beliefs', 'qualities'],
  },
  vision: {
    title: 'Vision', noun: 'vision',
    subject: 'What future can you imagine?',
    body: 'Describe a day in that future.',
    hint: 'Write in the present tense. Where are you, who is nearby and how do you spend your time?',
    action: 'What would need to happen halfway there, and what could begin today?',
    date: 'Looking ahead to', context: ['purpose', 'goals'],
  },
  projects: {
    title: 'Projects', noun: 'project',
    subject: 'Project name',
    body: 'What will be different when you finish?',
    hint: 'Describe a concrete outcome and the work it will take.',
    action: 'Next step', details: { area: 'Life area' }, date: 'Target date',
    stages: ['Planned', 'Active', 'Paused', 'Someday', 'Finished', 'Canceled'],
    context: ['goals'],
  },
  practices: {
    title: 'Practices', noun: 'practice',
    subject: 'What would you like to do regularly?',
    body: 'What will remind you?',
    hint: 'Name a specific time, place or event that can serve as a cue.',
    action: 'What is the smallest version that still helps?',
    stages: ['Trying', 'Keeping', 'Paused', 'Retired'], context: ['qualities'],
  },
  experiments: {
    title: 'Experiments', noun: 'trial',
    subject: 'What do you want to test?',
    body: 'What will you try?',
    hint: 'Try changing one thing at a time. What would help you judge the result?',
    action: 'What did you notice?', date: 'Check results on', dateRequired: true,
    stages: ['Planned', 'Running', 'Adopted', 'Inconclusive', 'Stopped'],
    context: ['beliefs'],
  },
  commitments: {
    title: 'Commitments', noun: 'commitment',
    subject: 'What have you agreed to?',
    body: 'Why does it matter to you?',
    hint: 'Who is counting on you? Consider what this costs in time and attention.',
    action: 'What would you keep, renegotiate or let go?',
    details: { area: 'Life area' }, date: 'Revisit on',
    stages: ['Considering', 'Keeping', 'Reduced', 'Deferred', 'Released', 'Fulfilled'],
    context: ['goals', 'values'],
  },
};

export function blankEntry(book) {
  return {
    subject: '', body: '', action: '',
    ...(book.date ? { until: '' } : {}),
    ...Object.fromEntries(Object.keys(book.details || {}).map(key => [key, ''])),
    ...(book.stages ? { stage: book.stages[0] } : {}),
  };
}

// One file per workspace. My Story can read the prose below the header. Life
// restores from the typed records so markup in a response is never executed.
export function exportBook(moduleId, entries, date) {
  const book = books[moduleId];
  const themes = new Set([book.title]);
  for (const [row] of entries) {
    for (const key of Object.keys(book.details || {})) {
      for (const term of row[key].split(',')) if (term.trim()) themes.add(term.trim());
    }
  }
  const header = stringify({
    title: book.title, date, themes: [...themes],
    direction: moduleId, entries,
  }, { aliasDuplicateObjects: false });
  const sections = entries.flatMap(versions => versions.map(row => {
    const context = [row.date, row.stage, row.area, row.roles, row.interests].filter(Boolean).join(' · ');
    return ['## ' + row.subject, context, row.body, row.action && book.action + '\n\n' + row.action,
      row.until && book.date + ' ' + row.until].filter(Boolean).join('\n\n');
  }));
  return '---\n' + header + '---\n\n' + sections.join('\n\n') + '\n';
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0100-01-01') return false;
  const day = new Date(value + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export function importBook(moduleId, text) {
  const header = text.replace(/\r\n?/g, '\n').match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!header) throw new Error('Expected a workbook');
  const data = parse(header[1], { schema: 'core', strict: true, maxAliasCount: 0 });
  if (data?.direction !== moduleId) throw new Error('Wrong workbook');
  return workbookEntries(moduleId, data.entries);
}

export function workbookEntries(moduleId, entries, { fillBlanks = false } = {}) {
  if (!Object.hasOwn(books, moduleId) || !Array.isArray(entries) || !entries.length) throw new Error('Expected workbook entries');
  const book = books[moduleId];
  const blank = blankEntry(book);
  const fields = Object.keys(blank);
  return entries.map(versions => {
    if (!Array.isArray(versions) || !versions.length) throw new Error('Missing history');
    return versions.map(entry => {
      const row = fillBlanks ? { ...blank, ...entry } : entry;
      if (!validDate(row?.date) || fields.some(key => typeof row[key] !== 'string')
        || !row.subject.trim() || (book.stages && !book.stages.includes(row.stage))
        || (book.date && (row.until || book.dateRequired) && !validDate(row.until))) throw new Error('Invalid entry');
      return Object.fromEntries(['date', ...fields].map(key => [key, row[key]]));
    });
  });
}
