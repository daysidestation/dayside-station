import { useEffect, useState } from 'react';
import { IconBarbell, IconDeviceTv, IconPiano } from '@tabler/icons-react';
import ProfileAvatar from '@/lib/identity/ProfileAvatar.jsx';
import { ProportionBar } from '@/lib/ui';
import { useDeviceSnapshot } from '../../../../../frontend/src/lib/deviceActivity/useDeviceSnapshot.js';
import { activityLine } from '../../../../../frontend/src/lib/deviceActivity/activityLine.js';
import { currentAt } from '../../../../../frontend/src/lib/deviceActivity/progress.js';
import { progressOf } from '../../../../../shared/contracts/device-activity/contexts.mjs';
import { isScreenItself, pictureOf } from '../../../../../shared/contracts/device-activity/registry.mjs';
import { activityTitle, joinParts } from '../../../../../shared/contracts/device-activity/title.mjs';

const ICONS = { piano: IconPiano, page: IconBarbell };
const capital = word => word[0].toUpperCase() + word.slice(1);

/** What a screen is showing, in words, from its DeviceSnapshot. `on` is false when nothing says that anyone uses it. */
export function placeNow({ status, summary }, at) {
  if (status === 'loading') return { on: false, title: null };
  if (status !== 'ready' || summary.contactOnly) return { on: false, title: 'Not known' };
  if (summary.status?.reachable === false) return { on: false, title: 'Off' };
  const [entry] = summary.activities;
  if (!entry || isScreenItself(entry)) return { on: false, title: 'Nothing open' };
  if (entry.schema === 'app.running') {
    const { mode } = entry.payload;
    const inside = mode && mode !== 'menu' && mode.toLowerCase() !== entry.label.toLowerCase();
    return { on: Boolean(inside), title: joinParts([entry.label, inside ? capital(mode) : 'nothing open']) };
  }
  const item = entry.payload.currentItem;
  return { on: true, title: activityTitle(entry), from: item?.album ?? item?.artist ?? null, line: activityLine(entry, at), picture: pictureOf(entry) };
}

/** One place: what it is, what is open there now and who is using it, all known before anyone calls. */
export function PlaceNow({ place }) {
  const snapshot = useDeviceSnapshot(place.id);
  const { summary } = snapshot;
  const [readAt, setReadAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [broken, setBroken] = useState(null);
  const progress = summary?.activities[0] ? progressOf(summary.activities[0]) : null;
  const ticking = Boolean(progress?.advancing);
  useEffect(() => { setReadAt(Date.now()); setNow(Date.now()); }, [summary]);
  useEffect(() => {
    if (!ticking) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  const at = progress ? currentAt(progress, readAt, now) : undefined;
  const { on, title, from, line, picture } = placeNow(snapshot, at);
  const share = progress?.direction !== 'down' && progress?.total > 0 && at != null;
  const Icon = ICONS[place.kind] ?? IconDeviceTv;
  const { people } = place;
  return <span className="visit-place" data-on={on || undefined}>
    {picture && picture !== broken ? <img src={picture} alt="" loading="lazy" onError={() => setBroken(picture)} /> : <span className="visit-place__icon"><Icon aria-hidden="true" size={28} /></span>}
    <span>
      <strong>{place.name}</strong>
      {place.location && place.location !== place.name && <small className="visit-place__where">{place.location}</small>}
      {title && <span className="visit-place__now">{title}</span>}
      {share && <ProportionBar label={line} parts={[{ label: 'done', value: at, tone: 'accent' }, { label: 'left', value: progress.total - at, tone: 'neutral' }]} />}
      {(from || line) && <small>{joinParts([from, line])}</small>}
    </span>
    {people.length > 0 && <span className="visit-place__people">{people.map(({ id, name }) => <span key={id}>
      <span aria-hidden="true"><ProfileAvatar id={id} name={name} /></span>{name}</span>)}</span>}
  </span>;
}
