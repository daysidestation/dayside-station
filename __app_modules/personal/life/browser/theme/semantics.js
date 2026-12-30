import {
  IconTarget, IconAlertTriangle, IconTrendingDown, IconBrain,
  IconCalendarEvent, IconSeeding,
} from '@tabler/icons-react';

// One source of truth for goal-state color. Superset of every state the API emits.
const GOAL_STATE_COLORS = {
  dream: 'var(--ds-accent)', considered: 'var(--ds-info)', ready: 'var(--ds-info)', committed: 'var(--ds-success)',
  achieved: 'var(--ds-success)', failed: 'var(--ds-danger)', abandoned: 'var(--ds-text-mid)', invalidated: 'var(--ds-text-mid)', paused: 'var(--ds-warning)', evolved: 'var(--ds-accent)',
};
export const goalStateColor = (state) => GOAL_STATE_COLORS[state] || 'var(--ds-text-mid)';

export const beliefConfidenceColor = (confidence) => {
  if (confidence >= 0.8) return 'var(--ds-success)';
  if (confidence >= 0.5) return 'var(--ds-warning)';
  return 'var(--ds-danger)';
};

const DRIFT_STATUS_COLORS = {
  aligned: 'var(--ds-success)', drifting: 'var(--ds-warning)', reconsidering: 'var(--ds-danger)', insufficient_data: 'var(--ds-text-mid)',
};
export const driftStatusColor = (status) => DRIFT_STATUS_COLORS[status] || 'var(--ds-text-mid)';

const RULE_EFFECTIVENESS_COLORS = {
  effective: 'var(--ds-success)', mixed: 'var(--ds-warning)', ineffective: 'var(--ds-danger)', not_followed: 'var(--ds-danger)',
};
export const ruleEffectivenessColor = (effectiveness) => RULE_EFFECTIVENESS_COLORS[effectiveness] || 'var(--ds-text-mid)';

// Priority icons and labels identify each kind independently of color.
export const priorityTypeMeta = {
  goal_deadline:     { icon: IconTarget,          color: 'var(--ds-info)', label: 'Goal' },
  drift_alert:       { icon: IconTrendingDown,    color: 'var(--ds-warning)', label: 'Drift' },
  anti_goal_warning: { icon: IconAlertTriangle,   color: 'var(--ds-danger)', label: 'Warning' },
  dormant_belief:    { icon: IconBrain,           color: 'var(--ds-accent)', label: 'Belief' },
  ceremony_due:      { icon: IconCalendarEvent,   color: 'var(--ds-accent)', label: 'Ritual' },
  plan_gap:          { icon: IconSeeding,         color: 'var(--ds-success)', label: 'Setup' },
};
