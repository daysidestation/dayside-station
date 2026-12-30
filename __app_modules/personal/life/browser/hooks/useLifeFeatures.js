import { createContext, useContext, useMemo, useState } from 'react';
import { matchPath } from 'react-router-dom';
import { storyFormats } from '../views/story/storyFormats.js';
import { browserPreference } from '@/lib/browserPreference.js';

// One inventory drives entry routes, tabs, tools, the palette and preferences.
// The familiar URLs are also bookmarks and notification targets.
export const lifeSections = [
  { id: 'now', label: 'Lately', entries: [
    ['lately', 'Lately', 'now'],
  ] },
  { id: 'log', label: 'Lifelog', entries: [
    ['timeline', 'Timeline', 'log', 'log/category/:category'],
    ['photos', 'Photos', 'log/photos'],
    ['journal', 'Journal', 'log/journal'],
    ['map', 'Map', 'log/map'],
    ['activity', 'Activity', 'log/activity'],
    ['trends', 'Trends', 'log/trends'],
    ['archive', 'Archive', 'log/archive'],
    ['atlas', 'Atlas', 'atlas'],
  ] },
  { id: 'story', label: 'My Story', entries: [
    ['story', 'My Story', 'story'],
    ['story-zero', 'Volume Zero'],
    ...storyFormats.filter(item => item.kind !== 'memory').map(item => ['story-' + item.kind, item.label]),
    ['story-voice', 'Voice memos'],
    ['story-ai', 'Draft with AI'],
  ] },
  { id: 'self', label: 'Self', entries: [
    ['portrait', 'Portrait', 'self'],
    ['purpose', 'Purpose', 'plan'],
    ['values', 'Values', 'plan/values'],
    ['beliefs', 'Beliefs', 'plan/beliefs'],
    ['qualities', 'Qualities', 'plan/qualities'],
    ['patterns', 'Patterns', 'self/patterns'],
  ] },
  { id: 'plan', label: 'Direction', entries: [
    ['goals', 'Goals', 'plan/goals', 'plan/goals/:goalId'],
    ['alignment', 'Alignment', 'plan/alignment'],
    ['vision', 'Vision', 'plan/vision'],
    ['projects', 'Projects', 'plan/projects'],
    ['practices', 'Practices', 'plan/practices'],
    ['experiments', 'Experiments', 'plan/experiments'],
    ['commitments', 'Commitments', 'plan/commitments'],
    ['ceremonies', 'Check-ins', 'plan/ceremonies', 'ceremony/:type'],
  ] },
  { id: 'tools', label: 'Tools', entries: [
    ['review', 'Reflect', 'review'],
    ['coach', 'Ask', 'coach'],
    ['triage', 'Triage', 'now/triage'],
    ['search', 'Search'],
    ['capture', 'Capture'],
    ['notes', 'Links to Notes'],
    ['focus', 'In focus on Lately'],
  ] },
];

export const lifeModules = lifeSections.flatMap(({ id: group, entries }) =>
  entries.map(([id, label, path, ...aliases]) => ({ id, label, group, href: path && '/life/' + path, aliases })));

export function moduleForPath(pathname) {
  if (/^\/life\/log\/\d{4}-\d{2}-\d{2}\/?$/i.test(pathname)) return 'timeline';
  return lifeModules.find(item => item.href && (matchPath(item.href, pathname) ||
    item.aliases.some(path => matchPath('/life/' + path, pathname))))?.id;
}

const all = lifeModules.map(m => m.id);
const dependency = { 'story-ai': 'ai', journal: 'journalist', triage: 'triage', notes: 'notes' };
const available = { enabled: () => true, home: '/life/now', modules: lifeModules };
export const LifeFeatures = createContext(available);
export const useLifeFeatures = () => useContext(LifeFeatures);

// These are presentation preferences. API permissions remain server-owned.
export function useLifePreferences(account, off) {
  const storage = useMemo(() => browserPreference(
    'life.modules.v1.' + encodeURIComponent(account || 'local'), all, raw => {
      const ids = JSON.parse(raw);
      return Array.isArray(ids) && lifeModules.some(m => m.href && ids.includes(m.id)) ? ids : all;
    }), [account]);
  const [selection, setSelection] = useState(() => ({ storage, ids: storage.read() }));
  if (selection.storage !== storage) setSelection({ storage, ids: storage.read() });
  return useMemo(() => {
    const allowed = lifeModules.filter(m => !off?.some(flag => flag.id === dependency[m.id]));
    const chosen = allowed.filter(m => selection.ids.includes(m.id));
    const modules = chosen.some(m => m.href) ? chosen : allowed.filter(m => m.id === 'lately');
    return {
      allowed, modules,
      enabled: id => modules.some(item => item.id === id),
      home: modules.find(m => m.href).href,
      save(ids) {
        if (!allowed.some(m => m.href && ids.includes(m.id))) return;
        storage.write(JSON.stringify(ids));
        setSelection({ storage, ids });
      },
    };
  }, [storage, selection, off]);
}
