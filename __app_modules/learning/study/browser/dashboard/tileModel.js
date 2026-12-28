import { studyGroups } from '../schedule.js';

function group(id, label, rows) {
  return { id, label, rows, count: rows.length };
}

function scheduled(tile, data) {
  const { current, due, finished, days, missed, upcoming, next } = studyGroups(data);
  const primary = next ?? current.find(item => !item.complete);
  const total = due.length;
  const completed = finished.length;
  const pace = days ? ' · ' + days + (days === 1 ? ' day' : ' days') + ' left this week' : '';
  return {
    primary, completed, total,
    progressText: completed + ' of ' + total + ' due chapters complete' + pace,
    groups: [
      group('current', 'This week', current),
      tile.showCatchUp && group('missed', 'Catch up', missed),
      tile.showUpcoming && group('upcoming', 'Coming up', upcoming),
      group('finished', 'Completed', [...finished].reverse()),
    ].filter(item => item.count),
    empty: missed.length ? 'No readings due today' : upcoming.length ? 'Caught up' : 'Schedule complete',
  };
}

export function tileModel(tile, source, data) {
  if (source.kind === 'scripture') return scheduled(tile, data);
  const { items, today, next, cursor } = data;
  const continuous = !source.paced && tile.pacing === 'continuous';
  const active = items.filter(item => !item.hold && !(item.waitUntil > today));
  const finished = active.filter(item => item.complete);
  const groups = [];
  if (source.paced) {
    groups.push(group('current', 'Due now', active.filter(item => !item.complete && !(item.skipAfter < today))));
    if (tile.showCatchUp) groups.push(group('missed', 'Catch up', active.filter(item => !item.complete && item.skipAfter < today)));
    if (tile.showUpcoming) groups.push(group('upcoming', 'Coming up', items.filter(item => !item.hold && item.waitUntil > today)));
  } else {
    groups.push(group('curriculum', continuous ? 'Browse' : 'Curriculum', active));
  }
  if (continuous) {
    const recent = active.filter(item => item.lastPlayed)
      .sort((a, b) => new Date(b.lastPlayed) - new Date(a.lastPlayed));
    groups.push(group('recent', 'Recent', recent));
  } else {
    groups.push(group('finished', 'Completed', finished));
  }
  const total = continuous ? null : source.paced ? active.length : data.total;
  const completed = source.paced ? finished.length : data.completed ?? finished.length;
  const progressText = continuous ? '' : total == null ? completed + ' completed'
    : completed + ' of ' + total + (source.paced ? ' due lessons' : ' lessons');
  return {
    primary: next, completed, total, progressText,
    groups: groups.filter(item => item.count || (cursor && ['curriculum', 'current'].includes(item.id))),
    empty: cursor ? 'More lessons available' : total && total === completed ? 'All lessons complete'
      : source.paced ? 'No lessons due today' : 'No lessons available',
  };
}
