// browse/OccasionTiles.jsx
// Occasions on the start page (job 3; media-app.md "The start page, section by
// section"): the household's occasions for now, worked out nightly on the
// server (GET api/v1/media/occasions), the likeliest first. Each is one line
// of a list (no boxes): the occasion's name with its screen beside it, what
// starting it would do under that, and its one action as words at the line's
// end. The likeliest occasion's name is a size larger. A line says:
// "Next: Genesis 12 · 3 items · 22 min" (Start: a programme or a watchlist,
// read from its resolved queue) or "Pick from 33" (Pick: a menu or a weekly
// list, which opens its page).
//
// A tile is shown only once its list resolves to at least one item. A failed
// or empty answer hides the whole section without a word: there is never an
// empty Occasions section.
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Title } from '@mantine/core';
import { PlainButton } from "../shared/PlainButton.jsx";
import { IconPlayerPlayFilled, IconChevronRight } from '@tabler/icons-react';
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import mediaLog from "../logging/mediaLog.js";
import { inTime } from "../shared/waits.jsx";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { findPlace } from "../fleet/findDevice.js";
import { itemKind } from "../habits/mediaHabits.js";
import { canPlayOn, deviceWords, unableWords } from "../habits/playDestination.js";
import { contentIdToBrowsePath } from "./browsePath.js";

export const OCCASIONS_PATH = 'api/v1/media/occasions';

/** The occasions read for this screen and the one it plays to. */
export function occasionsPath(target = null) {
  return target ? `${OCCASIONS_PATH}?target=${encodeURIComponent(target)}` : OCCASIONS_PATH;
}

/**
 * A ledger screen id → the fleet id a dispatch targets (`fleet:office-tv` →
 * `office-tv`). Only fleet screens: a `browser:` id (or anything else) is
 * refused, since an occasion is never started on someone's browser.
 */
export function dispatchIdOf(screenId) {
  const id = String(screenId ?? '');
  if (id.startsWith('fleet:')) return id.slice('fleet:'.length) || null;
  if (id.startsWith('screen:')) return id.slice('screen:'.length) || null;
  return null;
}

// A length someone can picture: minutes up to three hours, then hours.
function minutes(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const mins = Math.max(1, Math.round(seconds / 60));
  return mins > 180 ? `${Math.round(mins / 60)} h` : `${mins} min`;
}

/** What starting it would do, in one line, from its resolved queue or list. */
export function occasionLine(occasion, preview) {
  if (!preview) return null;
  if (occasion.mode === 'start') {
    const first = preview.items[0];
    const total = Number.isFinite(preview.totalDuration) ? preview.totalDuration
      : preview.items.reduce((sum, item) => sum + (Number.isFinite(item?.duration) ? item.duration : 0), 0);
    return [first?.title ? `Next: ${first.title}` : null,
      `${preview.items.length} item${preview.items.length === 1 ? '' : 's'}`, minutes(total)].filter(Boolean).join(' · ');
  }
  if (occasion.kind === 'agenda') return "This week's list";
  return `Pick from ${preview.items.length}`;
}

async function resolvePreview(occasion) {
  const path = contentIdToBrowsePath(occasion.target);
  if (occasion.mode === 'start') {
    const body = await DaysideAPI(`api/v1/queue/${path}`);
    return { title: null, items: Array.isArray(body?.items) ? body.items : [], totalDuration: body?.totalDuration ?? null };
  }
  const body = await DaysideAPI(`api/v1/list/${path}`);
  let items = Array.isArray(body?.items) ? body.items : [];
  if (occasion.kind === 'agenda') {
    // A week that is not published answers a notice and only the link to the
    // published weeks: nothing to pick from this week.
    if (body?.notice) return { title: null, items: [], totalDuration: null };
    items = items.filter((item) => !String(item?.id ?? item?.contentId ?? '').endsWith('/weeks'));
  }
  return { title: body?.title ?? null, items, totalDuration: null };
}

/**
 * Each occasion's list, resolved once per target: `undefined` while it loads,
 * null when it failed or holds nothing, else `{title, items, totalDuration}`.
 */
function useOccasionPreviews(occasions) {
  const [batch, setBatch] = useState(null);
  const key = occasions.map((o) => `${o.id}|${o.mode}|${o.target}`).sort().join(',');
  const previews = batch?.key === key ? batch.values : {};
  useEffect(() => {
    let live = true;
    for (const occasion of occasions) {
      inTime(resolvePreview(occasion))
        .then((preview) => preview.items.length ? preview : null)
        .catch((error) => {
          mediaLog.homeOccasionUnresolved({ id: occasion.id, target: occasion.target, error: error?.message ?? String(error) });
          return null;
        })
        .then((preview) => { if (live) setBatch(prev => ({
          key, values: { ...(prev?.key === key && prev.values), [occasion.id]: preview },
        })); });
    }
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return previews;
}

// The line's facts break only between facts ("… · 4 items · 56 min").
function facts(line) {
  if (typeof line !== 'string' || !line.includes(' · ')) return line;
  const parts = line.split(' · ');
  return parts.map((part, i) => (
    <span key={i} className="occasion-tile-fact">{part}{i < parts.length - 1 ? ' · ' : ''}</span>
  ));
}

function OccasionTile({ occasion, preview, large, position, nameFor, run }) {
  const name = occasion.name ?? preview.title ?? 'Occasion';
  const screen = occasion.usualScreen ? (nameFor?.(occasion.usualScreen) ?? occasion.usualScreen) : null;
  const kind = occasion.kind && occasion.kind !== 'history' ? occasion.kind : null;
  const item = { id: occasion.target, title: name, type: kind ?? undefined, itemType: 'container' };
  const entryPoint = { point: 'home', section: 'occasions', position };
  const fleet = useContext(FleetContext);
  const fleetId = dispatchIdOf(occasion.usualScreen);
  const device = fleetId ? findPlace(fleet?.devices, fleetId) : null;
  // Pressed before the devices are known: it starts when they are.
  const [waiting, setWaiting] = useState(false);
  const reading = !!fleetId && !device && fleet?.loading === true && !fleet.unread?.list;
  const start = () => {
    if (reading) { setWaiting(true); return; }
    setWaiting(false);
    const targetIds = fleetId ? [fleetId] : undefined;
    mediaLog.homeOccasionStarted({ id: occasion.id, target: occasion.target, screen: occasion.usualScreen, position });
    const launchedFrom = { kind: kind ?? 'list', id: occasion.target, name };
    // Its usual screen is not there now, or takes no such thing: ask where, and say why.
    if (fleetId && fleet && !(device && canPlayOn(device, itemKind(item), deviceWords(device, fleet.registry?.byId)))) {
      const why = device ? unableWords({ unable: [device] }, itemKind(item))
        : fleet.error || fleet.unread?.list ? 'Your devices could not be read' : `${screen} is not among the devices now`;
      run('playOn', item, { entryPoint, launchedFrom, why });
      return;
    }
    run('playNow', item, { entryPoint, targetIds, launchedFrom });
  };
  useEffect(() => { if (waiting && !reading) start(); }); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = () => {
    mediaLog.homeOccasionPicked({ id: occasion.id, target: occasion.target, position });
    run('open', item, { via: 'occasion' });
  };
  const isStart = occasion.mode === 'start';
  return (
    <li className={`occasion-tile${large ? ' occasion-tile--large' : ''}`}
      data-testid={`home-occasion-${occasion.id}`} data-size={large ? 'large' : 'normal'}>
      <div className="occasion-tile-words">
        <span className="occasion-tile-head">
          <Title order={3} className="occasion-tile-name">{name}</Title>
          {screen ? <span className="occasion-tile-screen">{screen}</span> : null}
        </span>
        <span className="occasion-tile-line">{facts(occasionLine(occasion, preview))}</span>
      </div>
      <PlainButton
        className={`occasion-tile-action occasion-tile-action--${isStart ? 'start' : 'pick'}`}
        aria-label={isStart ? `Start ${name}${screen ? ` on ${screen}` : ''}` : `Pick from ${name}`}
        title={isStart ? undefined : `Pick from ${name}`}
        aria-busy={waiting || undefined}
        onClick={isStart ? start : pick}
      >
        {/* Start is the one worded action. A Pick line already says "Pick from 17":
            its end is the sign for a list that opens. */}
        {isStart ? <IconPlayerPlayFilled size={14} aria-hidden /> : <IconChevronRight size={18} stroke={1.6} aria-hidden />}
        {isStart ? 'Start' : null}
      </PlainButton>
    </li>
  );
}

function OccasionShape({ large }) {
  return (
    <li className={`occasion-tile${large ? ' occasion-tile--large' : ''}`} aria-hidden="true">
      <div className="occasion-tile-words">
        <span className="occasion-tile-head"><span className="occasion-tile-name"><SkeletonText width="9em" /></span></span>
        <span className="occasion-tile-line"><SkeletonText width="14em" /></span>
      </div>
      <span className="occasion-tile-action"><SkeletonText width="3em" /></span>
    </li>
  );
}

/** The occasions before they are known. */
export function OccasionsShape() {
  return <ul className="occasion-line" aria-hidden="true">{[0, 1, 2].map((i) => <OccasionShape key={i} large={i === 0} />)}</ul>;
}

/**
 * @param {{occasions: Object[], nameFor?: (screenId:string)=>string|null, run: Function, deviceId?: string|null}} props
 */
export function OccasionTiles({ occasions, nameFor = null, run, deviceId = null }) {
  const list = useMemo(() => (Array.isArray(occasions) ? occasions.filter((o) => o?.id && o?.target) : []), [occasions]);
  const previews = useOccasionPreviews(list);
  const shown = list.filter((o) => previews[o.id]);
  const loggedRef = useRef(null);
  const settled = list.every((o) => previews[o.id] !== undefined);
  useEffect(() => {
    if (!settled || !list.length) return;
    const key = shown.map((o) => o.id).join(',');
    if (loggedRef.current === key) return;
    loggedRef.current = key;
    mediaLog.homeOccasionsShown({ deviceId, offered: list.length, shown: shown.length, ids: shown.map((o) => o.id) });
  }, [settled, list, shown, deviceId]);
  if (settled && !shown.length) return null;
  return (
    <section className="home-row home-row--occasions" data-testid="home-row-occasions" aria-label="Occasions">
      <div className="home-row-head"><Title order={2} className="home-row-title">Occasions</Title></div>
      <ul className="occasion-line">
        {list.filter(o => previews[o.id] !== null).map((occasion, position) => previews[occasion.id] === undefined
          ? <OccasionShape key={occasion.id} large={position === 0} /> : (
          <OccasionTile key={occasion.id} occasion={occasion} preview={previews[occasion.id]}
            large={position === 0} position={position} nameFor={nameFor} run={run} />
        ))}
      </ul>
    </section>
  );
}

export default OccasionTiles;
