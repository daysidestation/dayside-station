import { infoUrl } from './browsePath.js';
import { ResumeChapter } from '../household/ResumeChapter.jsx';
// History (job 6): what the household played, on every screen, as sittings
// (GET /api/v1/media/household/history). One list grouped by day, one row per
// sitting, read down the clock: when it started ("6:36 PM" over "to 6:42"),
// one picture, its name ("In the car", "Piano lesson · <name>", "Family Home
// Evening", a show, a film, or the first song of a run of music) and
// "<screen> · 7 songs", or for one item how far it got. One select shows a single device's.
// A press opens the sitting: beside the list on a wide
// screen, in place on a narrow one. Opened, it has Resume or Play again, which replays
// what the sitting played (historyModel.sittingPlayTarget; an app's or a
// routine's sitting has none: that app or routine decides what plays next),
// and its items, eight at a time, each with the usual ⋯ verbs; items that
// share one cover are a numbered track list with the cover shown once.
// Spec: __docs/reference/media/media-app.md, "History (job 6)".
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { CoverArtSet } from "../shared/CoverArtSet.jsx";
import { CoverArt, CoverArtShape } from "../shared/CoverArt.jsx";
import { PlainButton } from "../shared/PlainButton.jsx";
import { ReadSlot } from "../shared/ReadSlot.jsx";
import { useEnded } from "../shared/waits.jsx";
import { Button } from '@/lib/ui/Button.jsx';
import { Select } from '@/lib/ui/Select.jsx';
import {
  IconBarbell, IconCalendarEvent, IconCar, IconChevronLeft, IconChevronRight, IconListDetails, IconMovie, IconMusic,
  IconPiano, IconPlayerPlayFilled, IconSchool,
} from '@tabler/icons-react';
import { useApiResource } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import { getDeviceId } from "../../../../../frontend/src/lib/deviceIdentity.js";
import { useRetryDegradedResource } from "../household/useRetryDegradedResource.js";
import { DaysideMediaPath } from "../../../../../frontend/src/lib/api.mjs";
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import mediaLog from "../logging/mediaLog.js";
import { HOUSEHOLD_PATHS, historyOf } from "../household/householdApi.js";
import { toItem } from "../household/householdModel.js";
import { useFavourites, useScreenNamer, householdResourceLogger } from "../household/useHousehold.js";
import { againLabels, verbsOf } from "../shared/itemVerbs.js";
import { useItemVerbs } from "../household/useItemVerbs.jsx";
import { ItemMenu } from "../household/ItemMenu.jsx";
import { titleProps } from "../household/titleAt.js";
import { thisPage } from "../fleet/thisPage.js";
import {
  clockLabel, countLabel, describedRow, describedSitting, groupByDay, groupByPart, isMinorSitting, isPlayableSitting, itemFrom, itemTitle,
  itemWindow, placeWords, playedOn, sharedCover, sharedFrom, sittingEnd, sittingMore, sittingPlayTarget,
  sittingDevices, sittingLookupId, sittingScreen, sittingTimes, sittingTitle, sittingWhen, sittingWhereLine,
} from "./historyModel.js";
import "./History.scss";

const EMPTY_COPY = 'Things played on any device will show up here.';
/** "Nothing played on Den TV in the last 14 days."; "on this browser", "on a browser" inside the sentence. */
const noneOn = (device) => `Nothing played on ${/^(This (browser|phone)|A browser)$/.test(device) ? device[0].toLowerCase() + device.slice(1) : device} in the last 14 days.`;
// From this width the opened sitting sits beside the list (History.scss uses the same number).
const WIDE_QUERY = '(min-width: 1100px)';
// Up to this width a row is a phone's (History.scss uses the same number): an opened sitting's items have no time column.
const NARROW_QUERY = '(max-width: 767px)';

const keyOf = (sitting) => sitting.id ?? `${sitting.deviceId}|${sitting.startedAt}`;

function kindIcon(sitting) {
  if (sitting.kind === 'app') {
    if (sitting.surface === 'piano') return IconPiano;
    if (sitting.surface === 'fitness') return IconBarbell;
    if (sitting.surface === 'school') return IconSchool;
    return IconListDetails;
  }
  if (sitting.kind === 'scheduled') return IconCalendarEvent;
  if (sitting.kind === 'occasion') return IconListDetails;
  if (sitting.kind === 'ambient') return sitting.surface === 'car' ? IconCar : IconMusic;
  return IconMovie;
}

/** The item whose picture stands for a sitting: its first that has one, else its first. */
const pictured = (sitting) => sitting.items.find((item) => item?.thumbnail) ?? sitting.items[0] ?? null;

/** The people a sitting named, as small photos; their names are already in the row's title. */
function Faces({ audience }) {
  const people = (Array.isArray(audience) ? audience : []).filter((p) => p && typeof p.id === 'string' && p.id);
  if (!people.length) return null;
  return (
    <span className="history-faces" data-testid="history-faces">
      {people.slice(0, 4).map((person) => (
        <img key={person.id} alt={person.name ?? ''} title={person.name ?? undefined}
          src={DaysideMediaPath(`/static/img/users/${person.id}`)}
          onError={(event) => {
            const img = event.currentTarget;
            if (img.dataset.fallback) return;
            img.dataset.fallback = '1';
            img.src = DaysideMediaPath('/static/img/users/user');
          }} />
      ))}
    </span>
  );
}

function playSitting(target, run, position) {
  const entryPoint = { point: 'history', position };
  if (target.mode === 'continue') return run('playNow', target.item, { entryPoint, start: target.start });
  return run('playItems', target.items[0], { items: target.items, entryPoint, start: target.start });
}

/** One played item as the verbs know it, named in words. */
function itemOf(row) {
  const title = itemTitle(row);
  const item = toItem({ ...row, title, kind: 'item' });
  return item ? { item, title } : null;
}

/** True once the element has come into view (and from the start where that cannot be watched for). */
function useSeen() {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return undefined;
    if (typeof IntersectionObserver !== 'function') { setSeen(true); return undefined; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    }, { rootMargin: '200px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [seen]);
  return [ref, seen];
}

/**
 * A sitting none of whose items the history read could describe (a catalog
 * that did not answer in time), with its first item looked up once `seen`: the
 * row then has a picture and a name in place of an icon and an id.
 */
function useDescribedSitting(sitting, seen) {
  const id = seen ? sittingLookupId(sitting) : null;
  const { data: info } = useApiResource(id ? infoUrl(id) : null, { swr: true });
  return useMemo(() => describedSitting(sitting, info), [sitting, info]);
}

/**
 * One item of an opened sitting. The history read describes only each
 * sitting's first few items; the rest arrive as the player reported them, with
 * no picture and sometimes a name cut short. Such an item is looked up (the
 * same read Detail uses) when its row comes into view, and shows its full
 * name, picture and album or show from then on.
 *
 * `track`: the sitting's items share one cover, shown once on the sitting, so
 * this is a line of a track list: its number, its name, who it is by when that
 * is not who the rest are by, and its time. No picture.
 */
function SittingItem({ row: stored, position, sitting, testId, favourites, run, tz, nameFor, inline, track = null, allFrom = null }) {
  const [ref, seen] = useSeen();
  const lookup = seen && !stored.thumbnail ? infoUrl(stored.contentId) : null;
  const { data: info } = useApiResource(lookup, { swr: true });
  const row = useMemo(() => describedRow(stored, info), [stored, info]);
  const named = itemOf(row);
  if (!named) return null;
  const { item, title } = named;
  const itemTestId = `${testId}-item-${position}`;
  const from = itemFrom(row, title);
  const got = placeWords(row, nameFor, sitting.surface);
  const line = (...parts) => {
    const said = parts.filter(Boolean).join(' · ');
    return said ? <span className="history-meta">{said}</span> : null;
  };
  const time = clockLabel(row.startedAt, tz);
  let main;
  if (track != null) {
    main = (
      <>
        <span className="history-item-no" aria-hidden>{track}</span>
        <span className="history-text">
          <span className="history-item-name" title={title}>{title}<ResumeChapter row={row} /></span>
          {line(from !== allFrom && from, got)}
        </span>
        <span className="history-time">{time}</span>
      </>
    );
  } else {
    main = (
      <>
        {inline ? null : <span className="history-time">{time}</span>}
        <CoverArt item={row} icon={kindIcon(sitting)} iconSize={18} className="history-item-thumb" />
        <span className="history-text">
          <span className="history-item-name" title={title}>{title}<ResumeChapter row={row} /></span>
          {line(inline && time, from, got)}
        </span>
      </>
    );
  }
  return (
    <li {...titleProps(item, { ref: (element) => { ref.current = element; } })} className="history-item" data-testid={itemTestId} data-content-id={row.contentId}
      data-track={track != null ? 'true' : undefined}>
      <PlainButton className="history-item-main" aria-label={`Open ${title}`}
        data-testid={`${itemTestId}-open`}
        onClick={() => run('open', item, { via: 'history' })}>
        {main}
      </PlainButton>
      <ItemMenu item={item} favourite={favourites.has(item.id)} testId={itemTestId}
        onVerb={(kind) => run(kind, item, { entryPoint: { point: 'history', position } })} />
    </li>
  );
}

/**
 * An opened sitting's items. A long one shows eight at a time, with a line
 * under them that moves on ("9–16 of 35 songs") or back ("1–8") and says when
 * the last began: the page keeps its length and the list is never a wall.
 * `inline`: no time column (a phone); each item's time starts its support line instead.
 */
function SittingItems({ sitting, testId, favourites, run, tz, nameFor, inline }) {
  const [start, setStart] = useState(0);
  const all = sitting.items.map((row, position) => ({ row, position })).filter(({ row }) => row?.contentId);
  const shown = itemWindow(sitting, all, start);
  const tracks = sharedCover(sitting) != null;
  const allFrom = tracks ? sharedFrom(sitting) : null;
  const paged = shown.next || shown.back;
  const end = paged ? sittingEnd(sitting, tz) : null;
  const move = (to) => {
    mediaLog.historySittingOpened({ kind: sitting.kind ?? null, surface: sitting.surface ?? null, count: sitting.count ?? null, from: to });
    setStart(to);
  };
  return (
    <CoverArtSet className="history-set" items={tracks ? [] : shown.rows.map(({ row }) => row)}>
      <ul className="history-items" data-testid={`${testId}-items`} data-tracks={tracks ? 'true' : undefined}>
        {shown.rows.map(({ row, position }, index) => (
          <SittingItem key={`${row.contentId}-${row.startedAt}`} row={row} position={position} sitting={sitting}
            testId={testId} favourites={favourites} run={run} tz={tz} nameFor={nameFor} inline={inline}
            track={tracks ? shown.start + index + 1 : null} allFrom={allFrom} />
        ))}
      </ul>
      {paged ? (
        <div className="history-rest" data-tracks={tracks ? 'true' : undefined}>
          {shown.back ? (
            <PlainButton className="history-rest-move history-rest-move--back" data-testid={`${testId}-back`} aria-label={`Show ${shown.back.label}`}
              onClick={() => move(shown.back.start)}>
              <IconChevronLeft size={16} aria-hidden /> {shown.back.label}
            </PlainButton>
          ) : null}
          {shown.next ? (
            <PlainButton className="history-rest-move" data-testid={`${testId}-rest`} aria-label={`Show ${shown.next.label}`}
              onClick={() => move(shown.next.start)}>
              {shown.next.label} <IconChevronRight size={16} aria-hidden />
            </PlainButton>
          ) : null}
          {end ? <span className="history-time">{end}</span> : null}
        </div>
      ) : null}
    </CoverArtSet>
  );
}

/**
 * What an opened sitting holds: Play again when it can be replayed, then its
 * items. A sitting of one item has no list to show: its row is already that
 * item, so Details and the ⋯ verbs sit beside Play again.
 */
function SittingBody({ sitting, position, favourites, run, tz, nameFor, inline = false, inPlace = false, about = '' }) {
  const testId = `history-sitting-${position}`;
  const target = isPlayableSitting(sitting) ? sittingPlayTarget(sitting) : null;
  const resumes = target?.start.startAt > 0;
  const again = target?.mode === 'queue' ? target.items : [target?.item];
  const targetTitle = target?.mode === 'continue' ? target.item.title : sittingTitle(sitting);
  const words = !target ? null : resumes
    ? { short: verbsOf(target.item).resumeVerb, sentence: `${verbsOf(target.item).resumeVerb} ${targetTitle}` }
    : againLabels(again, targetTitle);
  const rows = sitting.items.filter((row) => row?.contentId);
  const only = rows.length === 1 ? itemOf(rows[0]) : null;
  const onlyPosition = only ? sitting.items.indexOf(rows[0]) : -1;
  const onlyTestId = `${testId}-item-${onlyPosition}`;
  return (
    <>
      {(target || only) && (
        <div className="history-actions" data-testid={only ? `${testId}-items` : undefined}>
          {target && (
            <Button density="compact" className="history-play" aria-label={words.sentence}
              data-testid={`${testId}-play`} data-play-mode={target.mode}
              onClick={() => playSitting(target, run, position)}>
              <IconPlayerPlayFilled size={16} aria-hidden /> {words.short}
            </Button>
          )}
          {about && !only ? <span className="history-meta" data-testid={`${testId}-about`}>{about}</span> : null}
          {only && (
            <span className="history-only" data-testid={onlyTestId} data-content-id={rows[0].contentId}>
              {/* With nothing to play again, opening the item is the sitting's one button. */}
              <Button variant={target ? 'plain' : undefined} density="compact" className={target ? 'history-details' : undefined}
                aria-label={`Open ${only.title}`}
                data-testid={`${onlyTestId}-open`} onClick={() => run('open', only.item, { via: 'history' })}>
                Details
              </Button>
              {/* Opened in place there is no room for a third control: the item's page has the same verbs under More. */}
              {inPlace ? null : (
                <ItemMenu item={only.item} favourite={favourites.has(only.item.id)} testId={onlyTestId}
                  onVerb={(kind) => run(kind, only.item, { entryPoint: { point: 'history', position: onlyPosition } })} />
              )}
            </span>
          )}
        </div>
      )}
      {!only && <SittingItems key={keyOf(sitting)} sitting={sitting} testId={testId} favourites={favourites} run={run} tz={tz} nameFor={nameFor} inline={inline} />}
    </>
  );
}

function SittingRow({ sitting: stored, position, open, wide, narrow, onToggle, nameFor, favourites, run, tz }) {
  const [ref, seen] = useSeen();
  const sitting = useDescribedSitting(stored, seen);
  const testId = `history-sitting-${position}`;
  const title = sittingTitle(sitting);
  const more = sittingMore(sitting);
  // On a phone a run of music named by its first song says only where it played: "+4" after the
  // name already counts the songs, and the line stays clear of the time. Opened, the count and
  // who a shared-cover sitting's songs are all by stand beside Play again.
  const short = narrow && more > 0 ? sittingScreen(sitting, nameFor) : null;
  const line = short ?? sittingWhereLine(sitting, nameFor);
  const about = [short ? countLabel(sitting) : null, sharedFrom(sitting)].filter(Boolean).join(' · ');
  const times = sittingTimes(sitting, tz);
  const bodyId = `${testId}-body`;
  // An app's or a routine's sitting of one item has nothing to play again, so opened in place it
  // would hold a single link. Its row is that link: a press opens the item.
  const rows = sitting.items.filter((row) => row?.contentId);
  // The title its menu is for: what it is named by, though the picture may be a later one's.
  const named = rows[0] ? itemOf(rows[0])?.item : null;
  const direct = !wide && rows.length === 1 && !isPlayableSitting(sitting) ? itemOf(rows[0]) : null;
  const press = direct
    ? () => {
      mediaLog.historySittingOpened({ kind: sitting.kind ?? null, surface: sitting.surface ?? null, count: sitting.count ?? null, position, direct: true });
      run('open', direct.item, { via: 'history' });
    }
    : onToggle;
  return (
    <li ref={ref} className="history-sitting" data-testid={testId} data-kind={sitting.kind ?? 'unknown'}
      data-size={isMinorSitting(sitting) ? 'minor' : 'major'} data-open={open ? 'true' : 'false'}>
      <PlainButton className="history-sitting-main" {...titleProps(named)} aria-expanded={direct ? undefined : open} aria-controls={open && !direct ? bodyId : undefined}
        aria-label={direct ? `Open ${direct.title}` : undefined}
        data-testid={`${testId}-toggle`} onClick={press}>
        <span className="history-time" data-testid={`${testId}-time`}>
          {times ? <span>{times.start}</span> : null}
          {times?.end ? <span>{times.end}</span> : null}
        </span>
        <CoverArt item={pictured(sitting)} icon={kindIcon(sitting)} iconSize={22} className="history-picture" />
        <span className="history-text">
          <span className="history-name">
            <span data-testid={`${testId}-label`}>{title}</span>
            {more > 0 ? <span className="history-more" aria-label={`and ${more} more`}>{'\u00A0'}+{more}</span> : null}
            <Faces audience={sitting.audience} />
          </span>
          {line ? <span className="history-meta" data-testid={`${testId}-line`}>{line}</span> : null}
        </span>
      </PlainButton>
      {open && !wide && !direct && (
        <div id={bodyId} className="history-open">
          <SittingBody sitting={sitting} position={position} favourites={favourites} run={run} tz={tz} nameFor={nameFor} inline={narrow} inPlace about={about} />
        </div>
      )}
    </li>
  );
}

/** The opened sitting beside the list, on a wide screen. */
function SittingPane({ sitting: stored, position, nameFor, favourites, run, tz }) {
  const sitting = useDescribedSitting(stored, true);
  const title = sittingTitle(sitting);
  const more = sittingMore(sitting);
  const single = (sitting.count ?? sitting.items.length) <= 1;
  const by = sharedFrom(sitting);
  // One item: the row's own line (where, and what it was), then when. More: where, when, how many.
  const line = (single
    ? [sittingWhereLine(sitting, nameFor), sittingWhen(sitting, { tz })]
    : [sittingScreen(sitting, nameFor), sittingWhen(sitting, { tz }), countLabel(sitting)]).filter(Boolean).join(' · ');
  return (
    <aside className="history-pane" id={`history-sitting-${position}-body`} data-testid="history-pane" aria-label={title}>
      <div className="history-pane-head">
        <CoverArt alone item={pictured(sitting)} icon={kindIcon(sitting)} iconSize={48} className="history-pane-picture" />
        <div className="history-pane-text">
          <Title order={2} className="history-pane-title">
            {title}{more > 0 ? <span className="history-more"> +{more}</span> : null}
          </Title>
          {by ? <span className="history-pane-by" data-testid="history-pane-by">{by}</span> : null}
          <span className="history-meta">{line}</span>
          <Faces audience={sitting.audience} />
        </div>
      </div>
      <SittingBody sitting={sitting} position={position} favourites={favourites} run={run} tz={tz} nameFor={nameFor} />
    </aside>
  );
}

/** The list before it is read: a day's heading and the first of its sittings. */
export function HistoryShape() {
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false }) === true;
  return (
    <div className="history-day" aria-hidden="true">
      <div className="history-day-head"><Title order={2} component="div" className="history-day-title"><SkeletonText width="4em" /></Title></div>
      {narrow ? <Title order={3} component="div" className="history-part"><SkeletonText width="5em" /></Title> : null}
      <div className="history-list">
        {SHAPE_ROWS.map(([name, meta], i) => (
          <div key={i} className="history-sitting">
            <div className="history-sitting-main">
              <span className="history-time"><span><SkeletonText width="7ch" /></span></span>
              <CoverArtShape className="history-picture" />
              <span className="history-text">
                <span className="history-name"><SkeletonText width={name} /></span>
                <span className="history-meta"><SkeletonText width={meta} /></span>
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
const SHAPE_ROWS = [['12em', '9em'], ['9em', '11em'], ['14em', '8em'], ['8em', '10em'], ['11em', '9em'], ['13em', '7em'], ['10em', '11em'], ['9em', '8em']];

/** The opened sitting beside the list on a wide screen, before the list is read. */
export function HistoryPaneShape() {
  return (
    <div aria-hidden="true">
      <div className="history-pane-head">
        <CoverArtShape alone className="history-pane-picture" />
        <div className="history-pane-text">
          <Title order={2} component="div" className="history-pane-title"><SkeletonText width="10em" /></Title>
          <span className="history-meta"><SkeletonText width="14em" /></span>
        </div>
      </div>
    </div>
  );
}

/** One device's plays, or every device's. Its place is kept while the list is read. */
function DeviceFilter({ devices, value, onChange, pending }) {
  const listed = value && !devices.includes(value) ? [...devices, value] : devices;
  if (pending) return <div className="history-filter ds-select" data-density="compact" aria-hidden="true"><SkeletonText width="6em" /></div>;
  if (listed.length < 2 && !value) return null;
  return (
    <Select density="compact" className="history-filter" aria-label="Played on" value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">Every device</option>
      {listed.map((name) => <option key={name} value={name}>{name}</option>)}
    </Select>
  );
}

/** The sittings of an answer, without rows that are none. */
const sittingsIn = (data) => (Array.isArray(data?.sittings) ? data.sittings.filter((s) => s && typeof s === 'object' && Array.isArray(s.items)) : []);

export function HistoryView() {
  const history = useApiResource(HOUSEHOLD_PATHS.history, {
    swr: true, label: 'media-history', logger: householdResourceLogger,
  });
  // Cold catalog lookups can leave the first read without pictures: one more read.
  useRetryDegradedResource(history, getDeviceId());
  const namer = useScreenNamer();
  const nameFor = useMemo(() => playedOn(namer, thisPage().name), [namer]);
  const [device, setDevice] = useState('');
  const favourites = useFavourites();
  const { run, overlays } = useItemVerbs();
  const [openId, setOpenId] = useState(null);
  const wide = useMediaQuery(WIDE_QUERY, false, { getInitialValueInEffect: false }) === true;
  const narrow = useMediaQuery(NARROW_QUERY, false, { getInitialValueInEffect: false }) === true;

  const everything = useMemo(() => sittingsIn(history.data), [history.data]);
  const deviceIds = useMemo(() => history.data?.devices ?? everything.map((sitting) => sitting.deviceId), [history.data, everything]);
  const devices = useMemo(() => sittingDevices(deviceIds, nameFor), [deviceIds, nameFor]);
  // One device's plays are in what was read, unless there was more than the answer holds: then they are asked for.
  const asked = device && history.data?.more ? deviceIds.filter((deviceId) => sittingScreen({ deviceId }, nameFor) === device) : [];
  const ofDevice = useApiResource(asked.length ? historyOf(asked) : null, { swr: true, label: 'media-history', logger: householdResourceLogger });
  useRetryDegradedResource(ofDevice, getDeviceId());
  const here = useMemo(() => (device ? everything.filter((sitting) => sittingScreen(sitting, nameFor) === device) : everything), [everything, device, nameFor]);
  // Until they are read, those the first answer has.
  const read = asked.length && (ofDevice.hasResult || !here.length) ? ofDevice : history;
  const { data, hasResult, loading, error, reload, revalidating } = read;
  const busy = loading || revalidating;
  const shown = useMemo(() => (read === ofDevice ? sittingsIn(data) : here), [read === ofDevice, data, here]); // eslint-disable-line react-hooks/exhaustive-deps

  const invalid = hasResult && !Array.isArray(data?.sittings);
  const readError = error ?? (invalid && !busy ? new Error('The history response did not include a sittings list.') : null);
  // The household's zone: day headings and clock times are the household's, not this browser's.
  const tz = typeof data?.tz === 'string' && data.tz ? data.tz : undefined;
  const days = useMemo(() => groupByDay(shown, { tz }), [shown, tz]);
  const choose = (name) => {
    mediaLog.historyFiltered({ device: name || null });
    setDevice(name);
  };

  useEffect(() => {
    if (!hasResult || invalid) return;
    mediaLog.historyShown({
      sittings: shown.length,
      days: days.length,
      kinds: shown.reduce((acc, s) => ({ ...acc, [s.kind ?? 'unknown']: (acc[s.kind ?? 'unknown'] ?? 0) + 1 }), {}),
      degraded: data?.degraded === true,
      tz: tz ?? null,
    });
  }, [data, hasResult, invalid]); // eslint-disable-line react-hooks/exhaustive-deps

  // Beside the list there is always a sitting open: the newest until one is chosen,
  // and a press on the open one leaves it open. In place, a second press closes it.
  const shownId = wide ? (shown.some((s) => keyOf(s) === openId) ? openId : (days[0]?.sittings[0] ? keyOf(days[0].sittings[0]) : null)) : openId;

  const toggle = useCallback((sitting, position) => {
    setOpenId((current) => {
      const opening = current !== keyOf(sitting);
      if (!opening && wide) return current;
      if (opening) {
        mediaLog.historySittingOpened({ kind: sitting.kind ?? null, surface: sitting.surface ?? null, count: sitting.count ?? null, position });
      }
      return opening ? keyOf(sitting) : null;
    });
  }, [wide]);

  // A phone has no clock column to read down, so a day that ran through several parts
  // ("Evening", "Afternoon") is headed by them; the newest day always is, so the list's shape
  // knows it. Elsewhere, and for another short day, one list.
  const dayParts = (day) => {
    const parts = narrow ? groupByPart(day.sittings, tz) : [];
    return parts.length > 1 || (parts[0]?.label && day === days[0]) ? parts : [{ key: 'all', label: null, sittings: day.sittings }];
  };

  const { outcome, retry } = useEnded(dataOutcome({
    data: hasResult && !invalid ? data : null, loading: busy, error: readError, isEmpty: () => shown.length === 0,
  }), reload);
  const stale = Boolean(readError) && !busy && hasResult && !invalid;
  let body = null;
  // The pane waits with the list, and keeps its space when that failed: the list has the message and Retry.
  let pane = !wide ? null : outcome === 'loading'
    ? <DataSlot componentId="HistoryView" regionId="HistoryPane" name="what was played" outcome="loading" placeholder={HistoryPaneShape} className="history-pane" />
    : outcome === 'failed' ? <div className="history-pane ds-slot__held" aria-hidden="true"><HistoryPaneShape /></div> : null;
  if (outcome === 'loaded') {
    let position = 0;
    body = (
      <>
        {days.map((day) => (
          <section key={day.key} className="history-day" aria-labelledby={`history-day-${day.key}`} data-testid={`history-day-${day.key}`}>
            <div className="history-day-head">
              <Title order={2} className="history-day-title" id={`history-day-${day.key}`}>{day.label}</Title>
              {day.date ? <span className="history-meta">{day.date}</span> : null}
            </div>
            {dayParts(day).map((part) => (
              <React.Fragment key={part.key}>
                {part.label ? <Title order={3} className="history-part" data-testid={`history-part-${day.key}-${part.key}`}>{part.label}</Title> : null}
                <ul className="history-list">
                  {part.sittings.map((sitting) => {
                    const at = position++;
                    const open = shownId === keyOf(sitting);
                    if (open && wide) {
                      pane = <SittingPane sitting={sitting} position={at} nameFor={nameFor} favourites={favourites} run={run} tz={tz} />;
                    }
                    return (
                      <SittingRow key={keyOf(sitting)} sitting={sitting} position={at} open={open} wide={wide} narrow={narrow}
                        onToggle={() => toggle(sitting, at)} nameFor={nameFor} favourites={favourites} run={run} tz={tz} />
                    );
                  })}
                </ul>
              </React.Fragment>
            ))}
          </section>
        ))}
      </>
    );
  }

  return (
    <div className="history-view" data-testid="history-view">
      <CoverArtSet className="history-main" items={shown.map(pictured)}>
        <div className="history-head">
          <Title order={1} className="history-title">History</Title>
          <DeviceFilter devices={devices} value={device} onChange={choose} pending={outcome === 'loading' && !device} />
        </div>
        <ReadSlot error={readError} componentId="HistoryView" regionId="History" name="history" outcome={outcome} placeholder={HistoryShape} onRetry={retry} refreshFailed={stale}
          className="history-days" data-testid={outcome === 'loading' ? 'history-loading' : outcome === 'failed' || stale ? 'history-error' : 'history-days'}
          empty={<p className="history-empty" data-testid="history-empty">{device ? noneOn(device) : EMPTY_COPY}</p>}>
          {body}
        </ReadSlot>
      </CoverArtSet>
      {pane}
      {overlays}
    </div>
  );
}

export default HistoryView;
