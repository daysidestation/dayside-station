import React, { useEffect, useReducer } from 'react';

const join = parts => parts.filter(value => value != null && value !== '').join(' · ');
const measure = (value, unit) => Number.isFinite(value) ? value + ' ' + unit : null;
const renderers = {
  'call.session@1': (p,label) => join([label,p.phase,p.audio && 'Audio' || null,p.video && 'Video' || null]),
  'navigation.browse@1': (p,label) => join([label,p.collectionId]),
  'scene.display@1': (p,label) => join([label,p.sceneId,p.paused ? 'Paused' : p.rotation]),
  'camera.live@1': (p,label) => join([label,p.feedId]),
  'app.running@1': (p, label) => label === 'App' ? p.appId : label,
  'fitness.workout@1': p => {
    const n = p.riderCount ?? p.participants?.length;
    return join(['Workout', n == null ? null : n + (n === 1 ? ' rider' : ' riders')]);
  },
  'media.playback@1': (p, label) => p.currentItem?.title || p.currentItem?.contentId || label,
  'piano.practice@1': p => join([p.instrument, p.voice, p.exercise, p.performing ? 'Performing' : null]),
  'piano.studio@1': p => join(['Studio', p.recording ? 'Recording' : null]),
  'game.session@1': p => p.title,
  'agenda.session@1': (p, label) => join([label, p.step]),
  'art.display@1': (p, label) => join([p.title ?? label, p.artist]),
  'media.slideshow@1': (p, label) => join([p.title ?? label, p.ordinal && p.count ? p.ordinal + '/' + p.count : null]),
};

function title(entry) {
  const render = renderers[entry.schema + '@' + entry.version];
  return render ? render(entry.payload, entry.label) : entry.label;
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

function Details({ entry }) {
  const p = entry.payload;
  const people = entry.audience?.people ?? p.audience?.people
    ?? entry.contexts?.find(c => c.schema === 'audience' && c.version === 1)?.payload.people;
  const riders = entry.schema === 'fitness.workout' && entry.version === 1 ? p.participants : null;
  const progress = entry.progress?.filter(v => v.current != null).map(v =>
    v.current + (v.total == null ? '' : '/' + v.total) + ' ' + v.unit);
  const playback = entry.schema === 'media.playback' && entry.version === 1;
  return <>
    <div>{join([title(entry), playback ? p.state : null, ...(progress?.length ? progress : [
      measure(playback ? p.position : p.elapsedSeconds, 's'),
    ])])}</div>
    {playback && p.upNext?.title && <div>Up next · {p.upNext.title}</div>}
    {people?.map((person, i) => <Person key={i} person={person}
      rider={riders?.find(r => r.personId === person.id)}/>)}
  </>;
}

export function ActivityView({ snapshot, compact = false }) {
  const { status, lastContactAt } = snapshot;
  const activities = useFreshActivities(snapshot);
  const primary = activities.find(e => e.primary);
  const age = lastContactAt == null ? null : Math.max(0, Math.floor((Date.now() - lastContactAt) / 1000));
  const offline = status?.reachable === false;
  const stale = offline || age >= 15
    ? join([offline ? 'Offline' : 'Out of date', age == null ? null : age + ' s ago']) : null;
  if (!primary || compact) return <>{join([stale, primary ? title(primary) : offline ? null : 'Idle'])}</>;

  const children = new Map(activities.map(e => [e.id, []]));
  const roots = [];
  for (const entry of activities) (children.get(entry.parentId) ?? roots).push(entry);
  function row(entry) {
    const session = entry.schema === 'media.playback' && entry.version === 1 ? entry.payload.sessionId : undefined;
    return <div key={session ? 'session:' + session : 'activity:' + entry.id}
      data-activity-id={entry.id} data-session-id={session} style={{ paddingInlineStart: entry.parentId ? '1em' : 0 }}>
      <Details entry={entry}/>
      {children.get(entry.id).map(row)}
    </div>;
  }
  return <div>{stale}{roots.map(row)}</div>;
}
