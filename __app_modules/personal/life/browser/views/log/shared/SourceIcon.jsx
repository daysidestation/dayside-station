import {
  IconRun, IconCalendar, IconScale, IconBrandGithub, IconBrandGmail, IconBrandLastfm,
  IconBrandStrava, IconBrandReddit, IconShoppingCart, IconChecklist, IconListCheck,
  IconNotebook, IconApple, IconMapPin, IconActivity, IconRoute, IconWalk,
} from '@tabler/icons-react';
import { humanize } from '../../../lib/format.js';

const SOURCE_MAP = {
  strava: { label: 'Strava', icon: IconBrandStrava },
  fitness: { label: 'Fitness', icon: IconRun },
  steps: { label: 'Steps', icon: IconWalk },
  calendar: { label: 'Calendar', icon: IconCalendar },
  weight: { label: 'Weight', icon: IconScale },
  github: { label: 'GitHub', icon: IconBrandGithub },
  gmail: { label: 'Gmail', icon: IconBrandGmail, count: 'total' },
  lastfm: { label: 'Last.fm', icon: IconBrandLastfm },
  reddit: { label: 'Reddit', icon: IconBrandReddit },
  shopping: { label: 'Shopping', icon: IconShoppingCart },
  todoist: { label: 'Todoist', icon: IconListCheck, count: 'total' },
  clickup: { label: 'ClickUp', icon: IconChecklist, count: 'total' },
  journalist: { label: 'Journal', icon: IconNotebook, count: 'totalMessages' },
  nutrition: { label: 'Nutrition', icon: IconApple },
  checkins: { label: 'Check-ins', icon: IconMapPin },
  'location-waypoints': { label: 'Location', icon: IconRoute },
};

export function sourceLabel(source) {
  return SOURCE_MAP[source]?.label ?? humanize(source);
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
