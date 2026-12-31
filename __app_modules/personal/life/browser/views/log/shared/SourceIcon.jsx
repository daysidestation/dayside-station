import {
  IconRun, IconCalendar, IconScale, IconCode, IconMail, IconMusic, IconPiano, IconBriefcase,
  IconBarbell, IconMessages, IconShoppingCart, IconChecklist, IconListCheck,
  IconNotebook, IconApple, IconMapPin, IconActivity, IconRoute, IconWalk,
} from '@tabler/icons-react';

// Keep provider keys for records and filters. Describe what was recorded in the UI.
const SOURCE_MAP = {
  strava: { label: 'Workouts', icon: IconBarbell },
  fitness: { label: 'Fitness', icon: IconRun },
  piano: { label: 'Piano', icon: IconPiano },
  work: { label: 'Work activity', icon: IconBriefcase, count: 'total' },
  steps: { label: 'Steps', icon: IconWalk },
  calendar: { label: 'Calendar', icon: IconCalendar },
  weight: { label: 'Weight', icon: IconScale },
  github: { label: 'Code activity', icon: IconCode },
  gmail: { label: 'Email', icon: IconMail, count: 'total' },
  lastfm: { label: 'Music log', icon: IconMusic },
  reddit: { label: 'Discussions', icon: IconMessages },
  shopping: { label: 'Shopping', icon: IconShoppingCart },
  todoist: { label: 'To-do list', icon: IconListCheck, count: 'total' },
  clickup: { label: 'Project tasks', icon: IconChecklist, count: 'total' },
  journalist: { label: 'Journal', icon: IconNotebook, count: 'totalMessages' },
  nutrition: { label: 'Nutrition', icon: IconApple },
  checkins: { label: 'Check-ins', icon: IconMapPin },
  'location-waypoints': { label: 'Location', icon: IconRoute },
};

export function sourceLabel(source) {
  return SOURCE_MAP[source]?.label ?? 'Other activity';
}

export function SourceIcon({ source, size = 16 }) {
  const Icon = SOURCE_MAP[source]?.icon ?? IconActivity;
  return <Icon size={size} stroke={1.75} aria-hidden focusable="false" />;
}

// A badge describes its day link, so it needs no separate tap target or tab stop.
export function SourceBadges({ sources }) {
  return <span className="life-source-badges">
    {Object.entries(sources).map(([source, record]) => {
      const field = SOURCE_MAP[source]?.count;
      const count = Array.isArray(record) ? record.length : field && record?.[field];
      return <span className="life-source-badge" key={source}>
        <SourceIcon source={source} />
        <span>{sourceLabel(source)}</span>
        {Number.isSafeInteger(count) && count > 1 && <b>{count.toLocaleString()}</b>}
      </span>;
    })}
  </span>;
}
