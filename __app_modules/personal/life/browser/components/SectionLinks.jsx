import { Link, useNavigate } from 'react-router-dom';
import {
  IconBook2, IconBooks, IconMap2, IconMessages, IconInbox, IconCalendar, IconBulb,
  IconTarget, IconCompass, IconUser, IconPhoto, IconNotebook, IconChartLine, IconFolder,
  IconTimeline, IconHeartbeat, IconDiamond, IconFlag, IconLeaf, IconClock, IconChecklist,
  IconFlask, IconSun, IconList, IconStars, IconMail, IconFocus2, IconHistory,
  IconCalendarWeek, IconCalendarMonth, IconBookmark, IconRoute, IconAddressBook,
} from '@tabler/icons-react';
import { Button, Select } from '@/lib/ui';

const icons = {
  now: IconSun, today: IconSun, inbox: IconMail, todos: IconChecklist, focus: IconFocus2,
  lately: IconHistory, overview: IconHistory, days: IconCalendar, reflections: IconNotebook,
  log: IconCalendar, timeline: IconTimeline, photos: IconPhoto, journal: IconBook2, map: IconMap2,
  activity: IconHeartbeat, trends: IconChartLine, archive: IconFolder, atlas: IconCompass,
  story: IconBooks, 'story-zero': IconAddressBook, 'story-daily': IconCalendar,
  'story-weekly': IconCalendarWeek, 'story-year': IconCalendarMonth, 'story-volume': IconBooks,
  'story-memory': IconBookmark, 'story-milestone': IconFlag, 'story-thread': IconRoute,
  alignment: IconCompass, portrait: IconUser, purpose: IconFlag, values: IconDiamond, beliefs: IconBulb, qualities: IconLeaf,
  patterns: IconStars, goals: IconTarget, projects: IconChecklist, practices: IconClock, experiments: IconFlask,
  vision: IconCompass, commitments: IconList, ceremonies: IconCalendar,
  coach: IconMessages, triage: IconInbox, review: IconNotebook,
};

export function ModuleIcon({ id, fallback }) {
  const Icon = icons[id] || icons[fallback] || IconBook2;
  return <Icon size={20} stroke={1.7} aria-hidden />;
}

// Routed destinations keep native links. Local collections keep their in-memory
// selection and draft state. Both render from the same list on either viewport.
export function SectionLinks({ items, current, label, pickerLabel = label, onSelect }) {
  const navigate = useNavigate();
  function choose(item) {
    if (!item) return;
    if (item.href) navigate(item.href, { state: item.state });
    else onSelect(item.id);
  }

  function row(item) {
    const { id, label: text, href, state, icon } = item;
    const active = id === current ? 'page' : undefined;
    const content = <><ModuleIcon id={icon ?? id} /><span>{text}</span></>;
    return href
      ? <Link key={id} to={href} state={state} className="life-section-item" aria-current={active}>{content}</Link>
      : <Button key={id} bare className="life-section-item" aria-current={active} onClick={() => choose(item)}>{content}</Button>;
  }

  const option = item => <option key={item.id} value={item.id}>{item.label}</option>;
  return <nav aria-label={label + ' sections'} className="life-sections">
    <label className="life-section-picker">{label}
      <Select density="compact" aria-label={pickerLabel} value={current}
        onChange={e => choose(items.flatMap(item => item.children ?? item).find(item => item.id === e.target.value))}>
        {items.map(item => item.children
          ? <optgroup key={item.label} label={item.label}>{item.children.map(option)}</optgroup>
          : option(item))}
      </Select>
    </label>
    <div className="life-section-list">
      {items.map(item => item.children
        ? <div key={item.label} className="life-section-group" role="group" aria-label={item.label}>
          <div className="life-section-heading">{item.label}</div>
          {item.children.map(row)}
        </div>
        : row(item))}
    </div>
  </nav>;
}
