import { useEffect, useState } from 'react';
import { Group, NativeSelect, Stack, Text, TextInput } from '@mantine/core';
import { Button, DataSlot, Sheet, Skeleton, SkeletonText, SubmitButton, dataOutcome, useSheetSubmission } from '@/lib/ui';
import { localDateKey } from '@/lib/calendarDay.js';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useTrackingSources } from '../../hooks/useTrackingSources.js';
import { GOAL_SOURCES } from '../../../portable/goalSources.mjs';
import { EVERY_DAY, WEEK, initialTracking, trackingSettings } from './goalTracking.js';
import './GoalTracking.scss';

export function useGoalDay() {
  const [day, setDay] = useState(() => localDateKey());
  useEffect(() => {
    const update = () => setDay(localDateKey());
    const timer = setInterval(update, 60000);
    window.addEventListener('focus', update);
    return () => { clearInterval(timer); window.removeEventListener('focus', update); };
  }, []);
  return day;
}

export function useGoalReadings(goals, today) {
  const requested = Object.fromEntries(goals.filter(g => g.tracking).map(g => [g.tracking.source, true]));
  return useTrackingSources({ ...requested, today });
}

function ReadingShape() {
  return <div className="life-reading-shape" aria-hidden="true"><SkeletonText width="70%" /></div>;
}

function SourcePickerShape() {
  return <div aria-hidden="true">
    <strong><SkeletonText width="10ch" /></strong>
    <small><SkeletonText width="85%" /></small>
    <Skeleton height="var(--ds-control-touch-target)" />
  </div>;
}

export function ReadingSlot({ feed, name = 'goal progress', placeholder = ReadingShape, children }) {
  if (!feed) return children;
  const { loading, error, retry, refreshFailed } = feed;
  const outcome = dataOutcome({ data: loading || error ? null : feed, loading, error });
  return <DataSlot componentId="ReadingSlot" regionId="placeholder" name={name} outcome={outcome} placeholder={placeholder} onRetry={retry}
    refreshFailed={refreshFailed} refused={error && !retry ? <span>{error}</span> : null}>
    {children}
  </DataSlot>;
}

const visibility = [
  { value: 'off', label: 'Keep off Now' },
  { value: 'always', label: 'Show on scheduled days' },
  { value: 'pending', label: 'Show until met on scheduled days' },
];

export function TrackingFields({ draft, setDraft, name }) {
  const { enabled } = useLifeFeatures();
  const { source, focus, days } = draft;
  const spec = GOAL_SOURCES[source];
  const today = useGoalDay();
  const feeds = useTrackingSources({ [source]: true, today });
  const feed = feeds[source];
  const update = changes => setDraft({ ...draft, ...changes });
  const options = Object.entries(GOAL_SOURCES)
    .filter(([id]) => id === source || !feeds[id] || feeds[id].available)
    .map(([value, { label }]) => ({ value, label }));
  const suggestion = source === 'plan' && options.find(({ value }) => GOAL_SOURCES[value].suggest?.test(name));
  const choose = source => setDraft({ ...draft, source, sourceId: '', target: '' });
  const showFocus = enabled('now') && enabled('focus');
  return <Stack gap="sm">
    <NativeSelect label="Track with" data={options} value={source}
      onChange={event => choose(event.currentTarget.value)} />
    {suggestion && <Group><Button variant="plain" density="compact" onClick={() => choose(suggestion.value)}>Use {suggestion.label}</Button></Group>}
    {spec.kind === 'check-in' && <Text size="sm">Check in once a day in Goals or on Now. Skipped weekdays won’t break a streak.</Text>}
    {spec.kind === 'target' && <>
      <TextInput maw="10rem" label={'Daily target (' + spec.unit + ')'} type="number" min={1} max={spec.max} step={1} required
        value={draft.target ?? ''} onChange={event => update({ target: event.currentTarget.value })} />
      <ReadingSlot feed={feed} name={spec.label}>
        <Text size="sm">{feed.value == null
          ? 'No reading for today yet.' : 'Today · ' + feed.value + ' ' + spec.unit}</Text>
      </ReadingSlot>
    </>}
    {spec.kind === 'reference' && (
      <ReadingSlot feed={feed} name={spec.label} placeholder={SourcePickerShape}>
        {feed.items.length ? <NativeSelect label={spec.item} value={draft.sourceId ?? ''}
          data={[{ value: '', label: 'Select ' + spec.item.toLowerCase() }, ...feed.items.map(item => ({ value: item.id, label: item.name + ' · ' + item.label }))]}
          description={spec.hint}
          onChange={event => update({ sourceId: event.currentTarget.value })} />
          : <Text size="sm">No records available. Choose another tracking method.</Text>}
      </ReadingSlot>
    )}
    {showFocus && <NativeSelect label="In focus" data={visibility} value={focus}
      onChange={event => update({ focus: event.currentTarget.value })} />}
    {((showFocus && focus !== 'off') || spec.kind === 'check-in' || !days.length) &&
      <fieldset className="life-schedule">
        <legend>Scheduled days</legend>
        <div>{WEEK.map((day, index) => (
          <Button key={day} density="compact" variant={days.includes(index) ? 'primary' : 'secondary'} aria-pressed={days.includes(index)}
            onClick={() => update({ days: EVERY_DAY.filter(d => d === index ? !days.includes(d) : days.includes(d)) })}>
            {day}
          </Button>
        ))}</div>
        {!days.length && <Text role="alert" size="sm">Choose at least one day.</Text>}
      </fieldset>}
  </Stack>;
}

export function TrackingEditor({ goal, updateTracking, close }) {
  const [draft, setDraft] = useState(goal.tracking ?? initialTracking);
  const { submit, saving, failure } = useSheetSubmission(close);
  const tracking = trackingSettings(draft);
  const save = () => updateTracking(goal.id, { tracking });
  return <Sheet open onClose={close} title="Goal tracking">
    <Stack component="form" gap="md" onSubmit={event => submit(event, save, !!tracking)}>
      <Text fw={600}>{goal.name}</Text>
      <fieldset disabled={saving} style={{ padding: 0, border: 0, margin: 0, minWidth: 0 }}>
        <TrackingFields draft={draft} setDraft={setDraft} name={goal.name} />
      </fieldset>
      {failure && <Text role="alert">Couldn’t save tracking. Your choices are still here.</Text>}
      <Group justify="flex-end">
        <Button density="compact" variant="secondary" onClick={close}>Cancel</Button>
        <SubmitButton density="compact" disabled={!tracking} pending={saving}>Save settings</SubmitButton>
      </Group>
    </Stack>
  </Sheet>;
}

export function CheckIn({ goal, today, updateTracking }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  if (goal.tracking?.source !== 'manual') return null;
  const done = goal.tracking.checkIns?.includes(today);
  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    setError(false);
    try { await updateTracking(goal.id, { date: today, done: !done }); }
    catch { setError(true); }
    finally { setBusy(false); }
  };
  return <>
    <Button variant="plain" density="compact" disabled={busy} onClick={toggle}
      aria-label={done ? 'Undo check-in for ' + goal.name : 'Mark ' + goal.name + ' done'}>
      {busy ? 'Saving…' : done ? 'Undo' : 'Mark done'}
    </Button>
    {error && <small role="alert">Couldn’t save your check-in. Try again.</small>}
  </>;
}
