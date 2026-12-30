import { Group, Text, ThemeIcon } from '@mantine/core';
import {
  IconRun, IconCalendar, IconScale, IconBrandGithub,
  IconMail, IconMusic, IconBrandReddit, IconShoppingCart,
  IconChecklist, IconNotebook, IconApple, IconMapPin,
} from '@tabler/icons-react';
import { humanize } from '../../../lib/format.js';

const SOURCE_MAP = {
  strava: { label: 'Strava', icon: IconRun },
  fitness: { label: 'Fitness', icon: IconRun },
  calendar: { label: 'Calendar', icon: IconCalendar },
  weight: { label: 'Weight', icon: IconScale },
  github: { label: 'GitHub', icon: IconBrandGithub },
  gmail: { label: 'Gmail', icon: IconMail },
  lastfm: { label: 'Last.fm', icon: IconMusic },
  reddit: { label: 'Reddit', icon: IconBrandReddit },
  shopping: { label: 'Shopping', icon: IconShoppingCart },
  todoist: { label: 'Todoist', icon: IconChecklist },
  clickup: { label: 'ClickUp', icon: IconChecklist },
  journalist: { label: 'Journal', icon: IconNotebook },
  nutrition: { label: 'Nutrition', icon: IconApple },
  checkins: { label: 'Check-ins', icon: IconMapPin },
};

export function sourceLabel(source) {
  return SOURCE_MAP[source]?.label ?? humanize(source);
}

export function SourceIcon({ source, size = 'md', decorative = false }) {
  const config = SOURCE_MAP[source] || { icon: IconChecklist };
  const Icon = config.icon;

  return (
    <ThemeIcon color="var(--ds-accent)" variant="transparent" size={size} aria-hidden={decorative || undefined}>
      <Icon size={16} />
    </ThemeIcon>
  );
}

export function LabeledSource({ source, size = 'md', textSize = 'var(--ds-type-detail)' }) {
  return (
    <Group gap="var(--ds-space-sm)" wrap="nowrap">
      <SourceIcon source={source} size={size} decorative />
      <Text fz={textSize}>{sourceLabel(source)}</Text>
    </Group>
  );
}
