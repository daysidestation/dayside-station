import { ArtFrame } from "../shared/ArtFrame.jsx";
import React, { useEffect, useMemo, useReducer, useState } from 'react';
import { progressOf } from '../../../../../shared/contracts/device-activity/contexts.mjs';
import { isPlayerOfAnother, isScreenItself, pictureOf } from '../../../../../shared/contracts/device-activity/registry.mjs';
import { currentAt } from '../../../../../frontend/src/lib/deviceActivity/progress.js';
import { activityTitle as title, joinParts as join } from '../../../../../shared/contracts/device-activity/title.mjs';
import { activityLine, activityNext } from '../../../../../frontend/src/lib/deviceActivity/activityLine.js';

const measure = (value, unit) => Number.isFinite(value) ? value + ' ' + unit : null;

/** The item whose picture an activity shows, or null when it has none. */
function pictureItemOf(entry) {
  const thumbnail = pictureOf(entry);
  if (!thumbnail) return null;
  const { currentItem } = entry.payload;
  return { ...currentItem, id: currentItem?.contentId ?? entry.payload.contentId ?? entry.id, thumbnail };
}

/** The item whose picture a device's activities show: its primary one's (a list of devices reads its covers from here). */
export function activityPicture(snapshot) {
  const primary = snapshot?.activities?.find(entry => entry.primary && !isScreenItself(entry));
  return primary ? pictureItemOf(primary) : null;
}

// One deadline per view, independent of the device's next long poll.
function useFreshActivities({ activities, observedAt, lastContactAt, status }) {
  const [, refresh] = useReducer(n => n + 1, 0);
  const now = Date.now();
  const age = now - lastContactAt;
  const showSeconds = status?.reachable === false || age >= 15000;
  let nextExpiry = lastContactAt == null ? Infinity
    : showSeconds ? now + 1000 - (age % 1000) : lastContactAt + 15000;
  const visible = activities.map(entry => {
    if (entry.schema !== 'fitness.workout' || entry.version !== 1 || !entry.payload.participants) return entry;
    const participants = entry.payload.participants.filter(rider => {
      const expires = (rider.sampledAt ?? observedAt) + 10000;
      if (!Number.isFinite(expires) || expires <= now) return false;
      nextExpiry = Math.min(nextExpiry, expires);
      return true;
    });
    return { ...entry, payload: { ...entry.payload, participants } };
  });
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(refresh, Math.max(0, nextExpiry - Date.now()));
    return () => clearTimeout(timer);
  }, [nextExpiry]);
  return visible;
}

function Person({ person, rider }) {
  return <div>{join([person.guest ? 'Guest' : person.name ?? person.role,
    measure(rider?.heartRateBpm, 'bpm'), measure(rider?.cadenceRpm, 'rpm'), measure(rider?.rings, 'rings')])}</div>;
}

/** How far it is, moving between two reports as fast as the screen says it does. */
function Moving({ progress, readAt, children }) {
  const [now, setNow] = useState(Date.now);
  const moves = progress?.advancing === true && progress.unit === 'seconds';
  useEffect(() => {
    if (!moves) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [moves]);
  return children(progress ? currentAt(progress, readAt, Math.max(now, readAt)) : null);
}

function Details({ entry, readAt, pictured }) {
  const p = entry.payload;
  const people = entry.audience?.people ?? p.audience?.people
    ?? entry.contexts?.find(c => c.schema === 'audience' && c.version === 1)?.payload.people;
  const riders = entry.schema === 'fitness.workout' && entry.version === 1 ? p.participants : null;
  const progress = progressOf(entry);
  const next = activityNext(entry);
  const picture = entry.primary && pictured ? pictureItemOf(entry) : null;
  return <>
    {picture && <ArtFrame item={picture} iconSize={28} className="fleet-card-thumb" />}
    <Moving progress={progress} readAt={readAt}>{at => <>
      <div>{join([title(entry), activityLine(entry, at),
        entry.schema === 'fitness.workout' ? measure(p.ringsTotal, 'rings') : null])}</div>
      {entry.primary && progress?.total > 0 && at !== null && <div className="fleet-activity-bar" role="progressbar"
        aria-label={`Progress of ${title(entry)}`} aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={Math.floor(progress.to ?? at)}>
        <span style={{ width: `${100 * (progress.to ?? at) / progress.total}%` }} />
      </div>}
    </>}</Moving>
    {next && <div>Up next · {next}</div>}
    {people?.map((person, i) => <Person key={i} person={person}
      rider={riders?.find(r => r.personId === person.id)}/>)}
  </>;
}

export function ActivityView({ snapshot, compact = false, pictured = true }) {
  const { status, lastContactAt } = snapshot;
  const readAt = useMemo(() => Date.now(), [snapshot]);
  const activities = useFreshActivities(snapshot).filter((entry, _at, all) => !isScreenItself(entry) && !isPlayerOfAnother(entry, all));
  const primary = activities.find(e => e.primary);
  const age = lastContactAt == null ? null : Math.max(0, Math.floor((Date.now() - lastContactAt) / 1000));
  const offline = status?.reachable === false;
  // One line of old activity says so without its age, which would move what is beside it every second.
  const undated = age == null || (compact && snapshot.stale && !offline);
  const stale = offline || age >= 15 || (compact && snapshot.stale)
    ? join([offline ? 'Offline' : 'Out of date', undated ? null : age + ' s ago']) : null;
  if (!primary || compact) return <>{join([stale, primary ? title(primary) : offline ? null : 'Idle'])}</>;

  const children = new Map(activities.map(e => [e.id, []]));
  const roots = [];
  for (const entry of activities) (children.get(entry.parentId) ?? roots).push(entry);
  function row(entry) {
    const session = entry.schema === 'media.playback' && entry.version === 1 ? entry.payload.sessionId : undefined;
    return <div key={session ? 'session:' + session : 'activity:' + entry.id}
      data-activity-id={entry.id} data-session-id={session} style={{ paddingInlineStart: entry.parentId ? '1em' : 0 }}>
      <Details entry={entry} readAt={readAt} pictured={pictured}/>
      {children.get(entry.id).map(row)}
    </div>;
  }
  return <div>{stale}{roots.map(row)}</div>;
}
