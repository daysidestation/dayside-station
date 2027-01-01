import { ReadingSlot, TrackingEditor, TrackingFields, CheckIn, useGoalDay, useGoalReadings } from './GoalTracking.jsx';
import { goalReading, initialTracking, trackingSettings, WEEK } from './goalTracking.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Progress, TextInput, Textarea } from '@mantine/core';
import { PlanReadSlot } from './PlanReadSlot.jsx';
import { GoalsShape } from './PlanShapes.jsx';
import './Plan.scss';
import { useGoals } from "../../hooks/useLifePlan.js";

import { goalStateColor } from "../../theme/semantics.js";
import { LifePage } from "../../components/index.js";
import { Button, DataSlot, Skeleton, dataOutcome } from '@/lib/ui';
import { formatDate } from "../../lib/format.js";
import { PlanCreateSheet } from "./PlanCreateSheet.jsx";

const STATE_GROUPS = [
  { label: 'Committed', states: ['committed'] },
  { label: 'Ready', states: ['ready'] },
  { label: 'Considered', states: ['considered'] },
  { label: 'Dreams', states: ['dream'] },
  { label: 'Paused', states: ['paused'] },
  { label: 'Failed', states: ['failed'] },
  { label: 'Closed', states: ['achieved', 'abandoned', 'invalidated', 'evolved'] },
];

function ProgressShape() {
  return <Skeleton height="0.4em" />;
}

function GoalRow({ goal, closed, sources, today, updateTracking, edit }) {
  const { enabled } = useLifeFeatures();
  const reading = goalReading(goal, sources, today);
  const pct = Math.round(reading.progress * 100);
  const source = goal.tracking?.source;
  const feed = sources[source];
  const waitingForProgress = feed?.loading && (source === 'exercise' || source === 'school');
  const pinned = enabled('focus') && enabled('now') && goal.tracking && goal.tracking.focus !== 'off';
  const schedule = pinned && (goal.tracking.days.length === 7 ? 'Daily' : goal.tracking.days.map(day => WEEK[day]).join(', '));
  const due = formatDate(goal.deadline);
  return (
    <div className="life-goal-item">
      <div className="life-plan__goal life-plan__row">
        <div className="life-plan__name">
          <Link to={`/life/plan/goals/${encodeURIComponent(goal.id)}`} className="life-goal-link">
            <strong>{goal.name}</strong>
          </Link>
          {goal.tracking && <div className="life-plan__note">
            <ReadingSlot feed={feed}>
              <span>{reading.label} · {reading.detail}</span>
            </ReadingSlot>
          </div>}
          {pinned && !closed && goal.state !== 'paused' && <div className="life-plan__note">
            In focus · {schedule}{goal.tracking.focus === 'pending' && ' · Until met'}
          </div>}
          <div className="life-plan__note">
            {[goal.quality, closed && goal.state, due && 'Due ' + due].filter(Boolean).join(' · ')}
          </div>
        </div>
        {(waitingForProgress || Number.isFinite(reading.progress)) && (
          <DataSlot componentId="GoalRow" regionId="Progress" name="goal progress" className="life-plan__measure" placeholder={ProgressShape}
            outcome={dataOutcome({ data: reading.progress, loading: waitingForProgress })}>
            {!goal.tracking && <small>{pct}%</small>}
            <Progress aria-label={`Progress toward ${goal.name}`} value={pct} color={goalStateColor(goal.state)} size="sm" />
          </DataSlot>
        )}
      </div>
      {!closed && <div className="life-row">
        <CheckIn goal={goal} today={today} updateTracking={updateTracking} />
        <Button variant="plain" density="compact" aria-label={'Tracking for ' + goal.name} onClick={() => edit(goal)}>Tracking</Button>
      </div>}
    </div>
  );
}

function GoalCreateSheet({ onClose, createGoal }) {
  const [name, setName] = useState('');
  const [why, setWhy] = useState('');
  const [milestone, setMilestone] = useState('');
  const [draft, setDraft] = useState(initialTracking);
  const tracking = trackingSettings(draft);
  const save = () => createGoal({
    ...(draft !== initialTracking && { tracking }),
    name: name.trim(),
    why: why.trim() || undefined,
    milestone: milestone.trim() || undefined,
  });

  return (
    <PlanCreateSheet noun="goal" onClose={onClose} save={save} valid={Boolean(name.trim() && tracking)}>
      <TextInput
        label="Goal"
        placeholder="What do you want to achieve?"
        required
        data-autofocus
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
      />
      <Textarea
        label="Why does this matter?"
        placeholder="The purpose behind it"
        autosize
        minRows={2}
        value={why}
        onChange={(e) => setWhy(e.currentTarget.value)}
      />
      <TextInput
        label="First milestone"
        placeholder="A concrete first step"
        value={milestone}
        onChange={(e) => setMilestone(e.currentTarget.value)}
      />
      <TrackingFields draft={draft} setDraft={setDraft} name={name} />
    </PlanCreateSheet>
  );
}

export function GoalsView({ username }) {
  const { goals, hasResult, loading, revalidating, error, refetch, createGoal, updateTracking } = useGoals(username);
  const [editing, setEditing] = useState(null);
  if (editing && !hasResult) setEditing(null);
  const today = useGoalDay();
  const sources = useGoalReadings(goals, today);
  const [opened, setOpened] = useState(false);
  const close = () => setOpened(false);
  const actions = (hasResult || opened) && <Button density="compact" onClick={() => setOpened(true)}>Add goal</Button>;
  const empty = <p className="life-muted">No goals yet. What would you like to achieve?</p>;
  const content = STATE_GROUPS.map(group => {
    const members = goals.filter(g => group.states.includes(g.state));
    if (!members.length) return null;
    return (
      <section key={group.label} className="life-plan__section">
        <h3>{group.label} <small className="life-muted">({members.length})</small></h3>
        {members.map(g => <GoalRow key={g.id} goal={g} closed={group.label === 'Closed'}
          today={today} sources={sources} updateTracking={updateTracking} edit={setEditing} />)}
      </section>
    );
  });

  return (
    <>
      <LifePage title="Goals" actions={actions} scrollReady={hasResult}>
        <PlanReadSlot componentId="GoalsView" regionId="Goals" label="Goals" data={hasResult ? goals : null} loading={loading || revalidating}
          error={error} refetch={refetch} placeholder={GoalsShape} empty={empty}>
          <div className="life-plan">{content}</div>
        </PlanReadSlot>
      </LifePage>
      {editing && <TrackingEditor goal={editing} updateTracking={updateTracking} close={() => setEditing(null)} />}
      {opened && <GoalCreateSheet createGoal={createGoal} onClose={close} />}
    </>
  );
}
