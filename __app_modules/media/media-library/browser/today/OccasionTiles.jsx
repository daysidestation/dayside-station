// today/OccasionTiles.jsx
// Usual for today (job 3; media-app.md "The start page, section by section"): the
// household's occasions for now, worked out nightly on the server (GET
// api/v1/media/occasions), the likeliest first. They are habits, not plans, so none has a
// clock time. Each is a row: a cover from what it would play (four of them when it is a list
// to pick from), its name, what it holds, and its one action at the end. A programme or a watchlist plays on its usual device ("Next:
// Genesis 12 · 3 items · 22 min", ▶ Play on Office TV); a menu or a weekly list opens
// ("Living Room TV · Pick from 33").
//
// The rows are drawn as soon as the occasions are known, each in its place and at its full height.
// What a row would do is read for it alone: it fills when its own list answers, and one that is
// slow, empty or cannot be read holds up no other and moves nothing.
import { contentIdPath } from '../../../../../frontend/src/lib/contentIdPath.js';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Title } from '@mantine/core';
import { Button } from '@/lib/ui/Button.jsx';
import { PlainButton } from "../shared/PlainButton.jsx";
import { IconPlayerPlayFilled, IconChevronRight } from '@tabler/icons-react';
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import mediaLog from "../logging/mediaLog.js";
import { cannotSee, refusalOf } from "../shared/refusal.js";
import { SignInButton, useReadAfterSignIn } from "../shared/ReadSlot.jsx";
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
import { reportingNote } from "../fleet/reportingLabel.js";
import { deviceStateLabel } from "../shell/stateCopy.js";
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

/**
 * What starting it would do, in up to two lines: what comes first, then how much it holds.
 * @param {{title: string|null, count: number, next?: Object|null, totalDuration?: number|null, notice?: string|null}|null} preview
 * @param {string|null} [device] - the name of its usual device, when it is picked from there
 */
export function occasionLines(occasion, preview, device = null) {
  if (occasion.mode === 'start') {
    if (!preview) return [];
    return [preview.next?.title ? `Next: ${preview.next.title}` : null,
      [`${preview.count} item${preview.count === 1 ? '' : 's'}`, minutes(preview.totalDuration)].filter(Boolean).join(' · ')].filter(Boolean);
  }
  return [device, !preview ? null : occasion.kind === 'agenda' ? preview.notice ?? "This week's list" : `Pick from ${preview.count}`].filter(Boolean);
}

async function resolvePreview(occasion) {
  const path = contentIdPath(occasion.target);
  if (occasion.mode === 'start') {
    // The item it would start at, and what the whole queue holds: never the queue itself.
    const { items: [next = null] = [], whole } = await DaysideAPI(`api/v1/queue/${path}?limit=1`);
    // Drawn by chance, another read (the play itself) begins with another item: none of them is next.
    return { title: null, count: whole.count, totalDuration: whole.totalDuration, next: whole.startsByChance ? null : next, picture: whole.thumbnail };
  }
  const body = await DaysideAPI(`api/v1/list/${path}`);
  let items = Array.isArray(body?.items) ? body.items : [];
  // The link to past weeks is nothing to pick from. A notice comes with a list too: the week was skipped, or
  // another week's list stands in.
  if (occasion.kind === 'agenda') items = items.filter((item) => !String(item?.id ?? item?.contentId ?? '').endsWith('/weeks'));
  if (!items.length && body?.unreadable) throw new Error(body.notice ?? 'The list cannot be read');
  return { title: body?.title ?? null, count: items.length, items, notice: body?.notice ?? null };
}

const keyOf = (occasion) => `${occasion.id}|${occasion.mode}|${occasion.target}`;

/**
 * A row for each occasion, in the order given, with what its own list answered: `preview` (null until then) or `error`.
 * `offers` is null while the occasions are not known. When every list has answered and none holds anything there are no
 * offers, or an `error` when one could not be read. An answer is kept while its occasion stays in the set.
 * @param {Object[]|null} occasions - null while they are not known
 * @returns {{offers: {occasion: Object, preview: Object|null, error: Error|null, retry: () => void}[]|null,
 *   loading: boolean, error: Error|null, reload: () => void}}
 */
export function useOccasionOffers(occasions, deviceId = null) {
  const list = useMemo(() => (occasions ? occasions.filter((o) => o?.id && o?.target) : null), [occasions]);
  const [answers, setAnswers] = useState(() => new Map());
  // The newest read of each list: an older one that answers late says nothing.
  const reads = useRef(new Map());
  const put = useCallback((key, answer) => setAnswers((all) => {
    const next = new Map(all);
    if (answer) next.set(key, answer); else next.delete(key);
    return next;
  }), []);
  const ask = useCallback((occasion) => {
    const key = keyOf(occasion);
    const read = {};
    reads.current.set(key, read);
    const answered = (answer) => { if (reads.current.get(key) === read) put(key, answer); };
    inTime(resolvePreview(occasion)).then((preview) => answered({ preview, error: null }), (error) => {
      mediaLog.homeOccasionUnresolved({ id: occasion.id, target: occasion.target, error: error?.message ?? String(error) });
      answered({ preview: null, error });
    });
  }, [put]);
  const retry = useCallback((occasion) => { put(keyOf(occasion), null); ask(occasion); }, [ask, put]);

  const key = list?.map(keyOf).sort().join(',') ?? null;
  useEffect(() => {
    const wanted = new Map((list ?? []).map((occasion) => [keyOf(occasion), occasion]));
    // Not in the set any more (they may have been somebody else's): nothing of them is kept.
    for (const gone of [...reads.current.keys()].filter((id) => !wanted.has(id))) { reads.current.delete(gone); put(gone, null); }
    for (const [id, occasion] of wanted) if (!reads.current.has(id)) ask(occasion);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // Unmounted, no read has anything to say.
  useEffect(() => () => reads.current.clear(), []);

  const offers = useMemo(() => list?.map((occasion) => ({
    occasion, preview: null, error: null, ...answers.get(keyOf(occasion)), retry: () => retry(occasion),
  })) ?? null, [list, answers, retry]);
  const all = Boolean(offers?.length) && offers.every((offer) => offer.preview || offer.error);
  const holding = offers?.filter((offer) => offer.preview?.count > 0) ?? [];
  useEffect(() => {
    if (all) mediaLog.homeOccasionsShown({ deviceId, offered: offers.length, shown: holding.length, ids: holding.map((offer) => offer.occasion.id) });
  }, [key, all]); // eslint-disable-line react-hooks/exhaustive-deps
  const reload = useCallback(() => { for (const occasion of list ?? []) retry(occasion); }, [list, retry]);
  if (!offers) return { offers: null, loading: true, error: null, reload };
  if (!all || holding.length) return { offers, loading: false, error: null, reload };
  // One that Retry could still bring is the one to tell of.
  const failed = offers.filter((offer) => offer.error).map((offer) => offer.error);
  const error = failed.find((one) => !refusalOf(one)) ?? failed[0] ?? null;
  return { offers: error ? null : [], loading: false, error, reload };
}

const kindOf = (occasion) => (occasion.kind && occasion.kind !== 'history' ? occasion.kind : undefined);

// Enough to fill a frame of four when some do not load.
const COVERS_TRIED = 12;
const COVER_SIZE = Object.freeze({ w: 240, h: 240 });
/** A menu's rows are links and come without a picture. Plex has one for its own; the display route draws a card of words for others. */
const coverOf = (row) => artUrlOf(row) ?? (/^plex:\d+$/.test(String(row?.id ?? '')) ? posterSrc(row.id, COVER_SIZE) : null);

/** The occasion with its covers: of a list to pick from, those of what is in it; else of what it would play next, or the first that has one. */
const covered = ({ occasion, preview }) => {
  const own = { id: occasion.target, type: kindOf(occasion) };
  if (occasion.mode === 'start') return { ...own, thumbnail: artUrlOf(preview?.next) ?? preview?.picture ?? null, art: preview?.next?.art };
  const items = preview?.items ?? [];
  const urls = [...new Set(items.map(coverOf).filter(Boolean))].slice(0, COVERS_TRIED);
  return { ...own, thumbnail: urls[0] ?? null, art: items.find(coverOf)?.art, urls };
};

/** Why a row has nothing to say of its list. */
const unreadWords = (error) => cannotSee(refusalOf(error), 'what is in it') ?? 'Couldn’t load what is in it';

function OccasionTile({ offer, cover, position, nameFor, run }) {
  const { occasion, preview, error, retry } = offer;
  const refusal = refusalOf(error);
  useReadAfterSignIn(refusal, retry);
  const reading = !preview && !error;
  const empty = preview?.count === 0;
  const name = occasion.name ?? preview?.title ?? (reading ? null : 'Occasion');
  const device = occasion.usualScreen ? (nameFor?.(occasion.usualScreen) ?? null) : null;
  const kind = kindOf(occasion);
  const item = { id: occasion.target, title: name, type: kind, itemType: 'container' };
  const entryPoint = { point: 'home', section: 'occasions', position };
  const fleet = useContext(FleetContext);
  const fleetId = dispatchIdOf(occasion.usualScreen);
  const place = fleetId ? findPlace(fleet?.devices, fleetId) : null;
  const silent = !!place && !!reportingNote(fleet, [place.id]);
  // Pressed before the devices are known, or before its list has answered: it starts when they are.
  const [waiting, setWaiting] = useState(false);
  const early = reading || (!!fleetId && !place && fleet?.loading === true && !fleet.unread?.list);
  const start = () => {
    if (early) { setWaiting(true); return; }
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
  useEffect(() => {
    if (!waiting || early) return;
    if (error || empty) setWaiting(false); else start();
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = () => {
    mediaLog.homeOccasionPicked({ id: occasion.id, target: occasion.target, position });
    run('open', item, { via: 'occasion' });
  };
  const isStart = occasion.mode === 'start';
  const lines = error ? [unreadWords(error)] : empty ? [preview.notice ?? 'Nothing in it now'] : occasionLines(occasion, preview, isStart ? null : device);
  // Its lines have their places before the words are known, and each is one line: a row that fills moves nothing.
  const places = isStart || device ? 2 : 1;
  return (
    <li className="occasion-tile" data-testid={`home-occasion-${occasion.id}`}>
      {reading ? <CoverArtShape /> : isStart ? <CoverArt item={cover} /> : <ArtMosaic item={cover} urls={cover.urls} />}
      <div className="occasion-tile-words" aria-busy={reading || undefined}>
        <Title order={3} className="occasion-tile-name">{name ?? <SkeletonText width="9em" />}</Title>
        {Array.from({ length: places }, (_, i) => (
          <span key={i} className="occasion-tile-line" title={lines[i]}>
            {lines[i] ?? (reading ? <SkeletonText width={i === 0 && isStart ? '14em' : '8em'} /> : null)}
          </span>
        ))}
      </div>
      {refusal === 'signed-out' && <SignInButton />}
      {error && !refusal && <Button variant="subtle" density="compact" aria-label={`Retry ${name}`} onClick={retry}>Retry</Button>}
      {!error && !empty && (
        <PlainButton
          className={`occasion-tile-action occasion-tile-action--${isStart ? 'start' : 'pick'}`}
          aria-label={isStart ? (device ? `${whereHeading(item, name ?? '')} ${device}${silent ? ' (not reporting)' : ''}` : itemLabels(item, null, { title: name }).sentence) : `Pick from ${name ?? 'this list'}`}
          aria-busy={waiting || undefined}
          onClick={isStart ? start : pick}
        >
          {isStart ? <IconPlayerPlayFilled size={16} aria-hidden /> : <IconChevronRight size={18} stroke={1.6} aria-hidden />}
          {isStart && <span className="occasion-tile-where">{device ? <>{silent ? deviceStateLabel('unknown') : whereHeading(item)}<strong>{device}</strong></> : itemLabels(item, null).short}</span>}
        </PlainButton>
      )}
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
            <span className="occasion-tile-line"><SkeletonText width="8em" /></span>
          </div>
        </li>
      ))}
    </CoverArtSet>
  );
}

/**
 * @param {{offers: {occasion: Object, preview: Object|null, error: Error|null, retry: () => void}[], nameFor?: (deviceId: string) => string|null, run: Function}} props
 */
export function OccasionTiles({ offers, nameFor = null, run }) {
  const covers = useMemo(() => offers.map(covered), [offers]);
  return (
    <section className="home-row home-row--occasions" data-testid="home-row-occasions" aria-labelledby="home-occasions-title">
      <div className="home-row-head"><Title order={2} className="home-row-title" id="home-occasions-title">Usual for today</Title></div>
      {/* One frame whatever arrives: a cover of another shape never resizes the rows already drawn. */}
      <CoverArtSet as="ul" className="occasion-line" items={covers} frame="square">
        {offers.map((offer, position) => (
          <OccasionTile key={offer.occasion.id} offer={offer} cover={covers[position]} position={position} nameFor={nameFor} run={run} />
        ))}
      </CoverArtSet>
    </section>
  );
}

export default OccasionTiles;
