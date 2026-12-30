import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Progress, TextInput, Textarea } from '@mantine/core';
import './Plan.scss';
import { useGoals } from "../../hooks/useLifePlan.js";

import { goalStateColor } from "../../theme/semantics.js";
import { LifePage, LoadingState, ErrorState } from "../../components/index.js";
import { Button, useRetryRegion } from '@/lib/ui';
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

function GoalRow({ goal, closed }) {
  const pct = Math.round(goal.progress * 100);
  const due = formatDate(goal.deadline);
  return (
    <Link to={`/life/plan/goals/${encodeURIComponent(goal.id)}`} aria-label={goal.name}
      className="life-goal-link life-plan__goal life-plan__row">
      <div className="life-plan__name">
        <strong>{goal.name}</strong>
        <div className="life-plan__note">
          {[goal.quality, closed && goal.state, due && 'Due ' + due].filter(Boolean).join(' · ')}
        </div>
      </div>
      {goal.progress != null && (
        <div className="life-plan__measure">
          <small>{pct}%</small>
          <Progress aria-label={`Progress toward ${goal.name}`} value={pct} color={goalStateColor(goal.state)} size="sm" />
        </div>
      )}
    </Link>
  );
}

function GoalCreateSheet({ onClose, createGoal }) {
  const [name, setName] = useState('');
  const [why, setWhy] = useState('');
  const [milestone, setMilestone] = useState('');
  const save = () => createGoal({
    name: name.trim(),
    why: why.trim() || undefined,
    milestone: milestone.trim() || undefined,
  });

  return (
    <PlanCreateSheet noun="goal" onClose={onClose} save={save} valid={Boolean(name.trim())}>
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
    </PlanCreateSheet>
  );
}

export function GoalsView({ username }) {
  const { goals, loading, revalidating, error, refetch, createGoal } = useGoals(username);
  const { regionProps, retry } = useRetryRegion(refetch, loading || revalidating);
  const [opened, setOpened] = useState(false);
  const close = () => setOpened(false);
  const actions = (!loading || opened) && <Button bare className="life-primary" onClick={() => setOpened(true)}>Add goal</Button>;
  let content;
  if (loading) content = <LoadingState />;
  else if (error) content = <ErrorState label="Goals" error={error} onRetry={retry} />;
  else if (goals.length === 0) {
    content = <p className="life-muted">No goals yet. What would you like to achieve?</p>;
  } else content = STATE_GROUPS.map(group => {
    const members = goals.filter(g => group.states.includes(g.state));
    if (!members.length) return null;
    return (
      <section key={group.label} className="life-plan__section">
        <h3>{group.label} <small className="life-muted">({members.length})</small></h3>
        {members.map(g => <GoalRow key={g.id} goal={g} closed={group.label === 'Closed'} />)}
      </section>
    );
  });

  return (
    <>
      <LifePage title="Goals" actions={actions} scrollReady={!loading && !error}>
        <section {...regionProps} className="life-plan" aria-label="Goals results">
          {content}
        </section>
      </LifePage>
      {opened && <GoalCreateSheet createGoal={createGoal} onClose={close} />}
    </>
  );
}
