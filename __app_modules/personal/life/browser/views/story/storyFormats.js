import { addCalendarDays } from '@/lib/calendarDay.js';

// The same categories organize the shelf, new accounts, and Customize Life.
export const storyFormats = [
  { kind: 'daily', label: 'Daily records', name: 'Daily record', group: 'By time', prompt: 'Which parts of the day do you want to remember?' },
  { kind: 'weekly', label: 'Weeklies', name: 'Weekly', group: 'By time', prompt: 'Which moments belong together this week?' },
  { kind: 'year', label: 'Years', name: 'Year in review', group: 'By time', prompt: 'Which weeks marked a change in the year?' },
  { kind: 'volume', label: 'Volumes', name: 'Volume', group: 'By time', prompt: 'Which years and turning points belong to this chapter?' },
  { kind: 'memory', label: 'Memories', name: 'Memory', group: 'By story', prompt: 'What brings this moment back to you?' },
  { kind: 'milestone', label: 'Milestones', name: 'Milestone', group: 'By story', prompt: 'What was different after this moment?' },
  { kind: 'thread', label: 'Threads', name: 'Thread', group: 'By story', prompt: 'Where else in your life does this story appear?' },
];
export const formatFor = kind => storyFormats.find(item => item.kind === kind);
export const visibleFormats = enabled => storyFormats.filter(item => item.kind === 'memory' || enabled('story-' + item.kind));

export function storyPeriod(kind, day) {
  if (kind === 'weekly') return { kind, date: addCalendarDays(day, -6), endDate: day };
  if (kind === 'year') {
    const year = day.slice(0, 4);
    return { kind, date: year + '-01-01', endDate: year + '-12-31' };
  }
  return { kind, date: day, endDate: '' };
}
