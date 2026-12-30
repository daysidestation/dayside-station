import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useState } from 'react';
import { browserPreference } from '@/lib/browserPreference.js';
import { localDateKey } from '@/lib/calendarDay.js';
import { Button, UiIcon } from '@/lib/ui';
import { Stack, Group, Text, Badge } from '@mantine/core';
import { Link } from 'react-router-dom';
import { priorityTypeMeta } from "../../theme/semantics.js";
import { useLifeUsername } from "../../hooks/useLifeUser.js";

const dismissalPreference = browserPreference('life.priorities.dismissed', [], raw => {
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [];
});

/**
 * Load the dismissed-card set, dropping any entries whose date segment isn't
 * today (dismissals are "for today, for this user" — they auto-expire) and
 * persisting the pruned set so localStorage doesn't grow unbounded.
 */
function loadDismissed(today) {
  const stored = dismissalPreference.read();
  const current = stored.filter(key => typeof key === 'string' && key.split(':')[1] === today);
  if (current.length !== stored.length) dismissalPreference.write(JSON.stringify(current));
  return new Set(current);
}

function routeFor(item) {
  if (item.type === 'ceremony_due' && item.ceremonyType) return `/life/ceremony/${item.ceremonyType}`;
  if (item.type === 'plan_gap') {
    return { purpose: '/life/plan', values: '/life/plan/values', goals: '/life/plan/goals' }[item.gap] || '/life/coach';
  }
  // related_value is only a real value id on drift_alert items; on goal_deadline
  // it's the goal's quality id, so routing it to /life/plan/values would be wrong.
  // The backend doesn't emit a goal id on goal_deadline items, so there's no
  // correct destination for those — leave them non-navigable.
  if (item.type === 'drift_alert' && item.related_value) return '/life/plan/values';
  return null;
}

export function PriorityList({ priorities = [] }) {
  const { enabled } = useLifeFeatures();
  const username = useLifeUsername();
  const today = localDateKey();
  const keyOf = (item) => `${username || 'anon'}:${today}:${item.type}:${item.title}`;
  const [dismissed, setDismissed] = useState(() => loadDismissed(today));

  const dismiss = (item) => {
    const next = loadDismissed(today);
    for (const key of dismissed) {
      if (key.split(':')[1] === today) next.add(key);
    }
    next.add(keyOf(item));
    setDismissed(next);
    dismissalPreference.write(JSON.stringify([...next]));
  };

  const sections = { goal_deadline: 'goals', ceremony_due: 'ceremonies', drift_alert: 'values', dormant_belief: 'beliefs', anti_goal_warning: 'goals' };
  const visible = priorities.filter(item => {
    const target = item.type === 'plan_gap' ? (['goals', 'purpose', 'values'].includes(item.gap) ? item.gap : 'coach') : sections[item.type];
    return (!target || enabled(target)) && !dismissed.has(keyOf(item));
  }).slice(0, 5);
  if (visible.length === 0) {
    return <Text fz="var(--ds-type-detail)" c="var(--ds-text-mid)">You&apos;re all caught up — nothing needs your attention right now.</Text>;
  }

  return (
    <Stack gap="var(--ds-space-sm)">
      {visible.map((item, i) => {
        const meta = priorityTypeMeta[item.type] || priorityTypeMeta.goal_deadline;
        const Icon = meta.icon;
        const route = routeFor(item);
        const titleLink = route ? { component: Link, to: route, className: 'life-action life-priority__link' } : {};
        return (
          <Group key={keyOf(item) + i} gap="var(--ds-space-sm)" wrap="nowrap" className="life-priority">
            <Icon color={meta.color} size={18} aria-hidden />
            <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
              <Text fz="var(--ds-type-detail)" fw={500} {...titleLink}>{
                item.title.replace(/deadline in -(\d+) days?$/, 'overdue by $1 days')
              }</Text>
              <Text fz="var(--ds-type-label)" c="var(--ds-text-mid)">{item.reason}</Text>
            </Stack>
            <Badge color={meta.color} variant="light" size="sm">{meta.label}</Badge>
            <Button variant="plain" density="compact" tone="muted" aria-label={`Dismiss ${item.title}`}
              className="life-priority__dismiss" onClick={() => dismiss(item)}>
              <UiIcon name="close" />
            </Button>
          </Group>
        );
      })}
    </Stack>
  );
}
