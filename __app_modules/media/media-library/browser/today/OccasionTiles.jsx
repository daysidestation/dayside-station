// today/OccasionTiles.jsx
// Usual for today (job 3; media-app.md "The start page, section by section"): the
// household's occasions for now, worked out nightly on the server (GET
// api/v1/media/occasions), the likeliest first. They are habits, not plans, so none has a
// clock time. Each is a row: a cover from what it would play (four of them when it is a list
// to pick from), its name, what it holds, and its one action at the end. A programme or a watchlist plays on its usual device ("Next:
// Genesis 12 · 3 items · 22 min", ▶ Play on Office TV); a menu or a weekly list opens
// ("Living Room TV · Pick from 33").
//
// An occasion is offered only once its list resolves to at least one item, and the section
// is drawn when every list has answered.
import { contentIdPath } from '../../../../../frontend/src/lib/contentIdPath.js';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Title } from '@mantine/core';
import { Facts } from "../shared/Facts.jsx";
import { PlainButton } from "../shared/PlainButton.jsx";
import { IconPlayerPlayFilled, IconChevronRight } from '@tabler/icons-react';
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import mediaLog from "../logging/mediaLog.js";
import { cannotSee, refusalOf } from "../shared/refusal.js";
import { inTime } from "../shared/waits.jsx";
import { CoverArtSet } from "../shared/CoverArtSet.jsx";
import { CoverArt, CoverArtShape } from "../shared/CoverArt.jsx";
import { ArtMosaic } from "../shared/ArtMosaic.jsx";
import { artUrlOf } from "../browse/artShape.js";
import { posterSrc } from "../surround/modules/posterImage.js";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { findPlace } from "../fleet/findDevice.js";
import { itemLabels, whereHeading } from "../shared/itemVerbs.js";
import { itemKind } from "../habits/mediaHabits.js";
import { canPlayOn, deviceWords, unableWords } from "../habits/playDestination.js";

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
  const path = contentIdPath(occasion.target);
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
 * The occasions that can be offered: those whose list holds something, each with it
 * (`{occasion, preview}`), in the order given. `offers` is null until every list has answered; a new
 * set of occasions keeps the last answer until its own is there. A list that could not be read is left
 * out while there is something to offer; with nothing else to offer that is the `error`.
 * @param {Object[]|null} occasions - null while they are not known
 * @returns {{offers: Object[]|null, loading: boolean, error: Error|null, reload: () => void}}
 */
export function useOccasionOffers(occasions, deviceId = null) {
  const list = useMemo(() => (occasions ? occasions.filter((o) => o?.id && o?.target) : null), [occasions]);
  const [read, setRead] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const key = list?.map((o) => `${o.id}|${o.mode}|${o.target}`).sort().join(',') ?? null;
  useEffect(() => {
    // Not known (any more: they were somebody else's): nothing of them is kept.
    if (!list) setRead(null);
    if (!list?.length) return undefined;
    let live = true;
    let error = null;
    Promise.all(list.map((occasion) => inTime(resolvePreview(occasion))
      .then((preview) => [occasion.id, preview.items.length ? preview : null])
      .catch((failed) => {
        // One that Retry could still bring is the one to tell of.
        if (!error || refusalOf(error)) error = failed;
        mediaLog.homeOccasionUnresolved({ id: occasion.id, target: occasion.target, error: failed?.message ?? String(failed) });
        return [occasion.id, null];
      }))).then((answers) => {
      if (!live) return;
      const ids = answers.filter(([, preview]) => preview).map(([id]) => id);
      mediaLog.homeOccasionsShown({ deviceId, offered: list.length, shown: ids.length, ids });
      setRead({ previews: new Map(answers), error: ids.length ? null : error });
    });
    return () => { live = false; };
  }, [key, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  const reload = useCallback(() => { setRead(null); setAttempt((n) => n + 1); }, []);
  if (list && !list.length) return { offers: list, loading: false, error: null, reload };
  if (!list || !read || read.error) return { offers: null, loading: !read?.error, error: read?.error ?? null, reload };
  return { offers: list.map((occasion) => ({ occasion, preview: read.previews.get(occasion.id) })).filter((offer) => offer.preview), loading: false, error: null, reload };
}


const kindOf = (occasion) => (occasion.kind && occasion.kind !== 'history' ? occasion.kind : undefined);

// Enough to fill a frame of four when some do not load.
const COVERS_TRIED = 12;
const COVER_SIZE = Object.freeze({ w: 240, h: 240 });
/** A menu's rows are links and come without a picture. Plex has one for its own; the display route draws a card of words for others. */
const coverOf = (row) => artUrlOf(row) ?? (/^plex:\d+$/.test(String(row?.id ?? '')) ? posterSrc(row.id, COVER_SIZE) : null);

/** The occasion with its covers: of a list to pick from, those of what is in it; else of the first it would play that has one. */
const covered = ({ occasion, preview }) => {
  const pick = occasion.mode !== 'start';
  const urls = pick ? [...new Set(preview.items.map(coverOf).filter(Boolean))].slice(0, COVERS_TRIED) : [];
  const first = preview.items.find(pick ? coverOf : artUrlOf);
  return { id: occasion.target, type: kindOf(occasion), thumbnail: urls[0] ?? artUrlOf(first), art: first?.art, urls };
};

function OccasionTile({ offer, cover, position, nameFor, run }) {
  const { occasion, preview } = offer;
  const name = occasion.name ?? preview.title ?? 'Occasion';
  const device = occasion.usualScreen ? (nameFor?.(occasion.usualScreen) ?? null) : null;
  const kind = kindOf(occasion);
  const item = { id: occasion.target, title: name, type: kind, itemType: 'container' };
  const entryPoint = { point: 'home', section: 'occasions', position };
  const fleet = useContext(FleetContext);
  const fleetId = dispatchIdOf(occasion.usualScreen);
  const place = fleetId ? findPlace(fleet?.devices, fleetId) : null;
  // Pressed before the devices are known: it starts when they are.
  const [waiting, setWaiting] = useState(false);
  const reading = !!fleetId && !place && fleet?.loading === true && !fleet.unread?.list;
  const start = () => {
    if (reading) { setWaiting(true); return; }
    setWaiting(false);
    const targetIds = fleetId ? [fleetId] : undefined;
    mediaLog.homeOccasionStarted({ id: occasion.id, target: occasion.target, screen: occasion.usualScreen, position });
    const launchedFrom = { kind: kind ?? 'list', id: occasion.target, name };
    // Its usual device is not there now, or takes no such thing: ask where, and say why.
    if (fleetId && fleet && !(place && canPlayOn(place, itemKind(item), deviceWords(place, fleet.registry?.byId)))) {
      const why = place ? unableWords({ unable: [place] }, itemKind(item))
        : fleet.error || fleet.unread?.list ? cannotSee(refusalOf(fleet.error), 'your devices') ?? 'Your devices could not be read' : `${device ?? 'Its usual device'} is not among the devices now`;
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
  const line = occasionLine(occasion, preview);
  return (
    <li className="occasion-tile" data-testid={`home-occasion-${occasion.id}`}>
      {isStart ? <CoverArt item={cover} /> : <ArtMosaic item={cover} urls={cover.urls} />}
      <div className="occasion-tile-words">
        <Title order={3} className="occasion-tile-name">{name}</Title>
        <span className="occasion-tile-line"><Facts line={isStart || !device ? line : `${device} · ${line}`} /></span>
      </div>
      <PlainButton
        className={`occasion-tile-action occasion-tile-action--${isStart ? 'start' : 'pick'}`}
        aria-label={isStart ? (device ? `${whereHeading(item, name)} ${device}` : itemLabels(item, null, { title: name }).sentence) : `Pick from ${name}`}
        aria-busy={waiting || undefined}
        onClick={isStart ? start : pick}
      >
        {isStart ? <IconPlayerPlayFilled size={16} aria-hidden /> : <IconChevronRight size={18} stroke={1.6} aria-hidden />}
        {isStart && <span className="occasion-tile-where">{device ? <>{whereHeading(item)}<strong>{device}</strong></> : itemLabels(item, null).short}</span>}
      </PlainButton>
    </li>
  );
}

/** The occasions before they are known. */
export function OccasionsShape() {
  return (
    <CoverArtSet as="ul" className="occasion-line" items={[]} aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <li key={i} className="occasion-tile">
          <CoverArtShape />
          <div className="occasion-tile-words">
            <span className="occasion-tile-name"><SkeletonText width="9em" /></span>
            <span className="occasion-tile-line"><SkeletonText width="14em" /></span>
          </div>
        </li>
      ))}
    </CoverArtSet>
  );
}

/**
 * @param {{offers: {occasion: Object, preview: Object}[], nameFor?: (deviceId: string) => string|null, run: Function}} props
 */
export function OccasionTiles({ offers, nameFor = null, run }) {
  const covers = useMemo(() => offers.map(covered), [offers]);
  return (
    <section className="home-row home-row--occasions" data-testid="home-row-occasions" aria-labelledby="home-occasions-title">
      <div className="home-row-head"><Title order={2} className="home-row-title" id="home-occasions-title">Usual for today</Title></div>
      <CoverArtSet as="ul" className="occasion-line" items={covers}>
        {offers.map((offer, position) => (
          <OccasionTile key={offer.occasion.id} offer={offer} cover={covers[position]} position={position} nameFor={nameFor} run={run} />
        ))}
      </CoverArtSet>
    </section>
  );
}

export default OccasionTiles;
