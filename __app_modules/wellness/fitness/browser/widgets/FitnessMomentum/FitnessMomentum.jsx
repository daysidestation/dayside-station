import { IconHourglassHigh } from '@tabler/icons-react';
import React, { useContext, useLayoutEffect, useEffect, useMemo, useRef, useState } from 'react';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { useScreenDataState, useScreenDataRefetch } from "../../../../../../__capabilities/screen-host/browser/data.mjs";
import { useFitnessScreen } from "../../useFitnessScreen.js";
import { resolveUserDisplayName } from "../../hooks/fitness/DisplayNameResolver.js";
import { Skeleton } from '@/lib/ui/Skeleton.jsx';
import RingIcon from '@/lib/icons/RingIcon.jsx';
import CoinIcon from '@/lib/icons/CoinIcon.jsx';
import GemIcon from '@/lib/icons/GemIcon.jsx';

import getLogger from '@/lib/logging/Logger.js';
import { createPortal } from 'react-dom';
import RewardCollection from '@/lib/economy/RewardCollection.jsx';
import { FitnessRewardsContext } from '../../player/overlays/WorkoutCoinCeremony.jsx';
import { keyDirection, nextInDirection } from '../../lib/homePadNav/spatialFocus.js';
import { useGamepadKeys } from "../../lib/useGamepadKeys.js";
import { computeMomentum, mondayWeekStart } from "./momentum.js";
import { readCache, writeCache } from '@/lib/kioskCache.js';
import { useRewardEpisodes } from "./reward/useRewardEpisodes.js";
import RewardEpisodeBadge from "./reward/RewardEpisodeBadge.jsx";
import RewardEpisodeFlow from "./reward/RewardEpisodeFlow.jsx";
import "./FitnessMomentum.scss";

const logger = getLogger().child({ component: 'fitness-momentum' });

/** The last good card for this fitness week (kioskCache.js); bump on a payload change. */
const CARD_CACHE_VERSION = 2;
const CARD_CACHE_KEY = 'fitnessMomentum.card:fitness';

// Low → high intensity, stacked bottom → top within a bar.
const ZONE_STACK = ['fire', 'hot', 'warm', 'active']; // DOM order = top → bottom

const ZONE_VAR = {
  active: 'var(--zone-active)',
  warm: 'var(--zone-warm)',
  hot: 'var(--zone-hot)',
  fire: 'var(--zone-fire)',
};

/**
 * Log-scaled segment heights within a bar. Active-zone rings usually dwarf the
 * higher zones; a ln(1+r) weighting compresses the big chunks so a little hot/
 * fire still earns a visible band. Heights are fractions of the bar fill, so
 * they always sum to the full fill (which stays linear in rings for an honest
 * week-over-week comparison).
 */
function zoneFractions(zones) {
  const weights = ZONE_STACK.map((z) => ({ z, w: zones[z] > 0 ? Math.log1p(zones[z]) : 0 }));
  const sum = weights.reduce((s, x) => s + x.w, 0);
  if (sum <= 0) return [];
  return weights.filter((x) => x.w > 0).map((x) => ({ z: x.z, frac: x.w / sum }));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '19 Oct' label from an epoch-ms window start (local date): no slash for a child to misread. */
export function dayLabel(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** The labels under one row of weeks: the month is written on the first, and again only where it changes. */
export function weekLabels(weeks) {
  const month = (ms) => (ms ? new Date(ms).getMonth() : null);
  return weeks.map(({ startMs }, i) => (
    startMs && i > 0 && month(startMs) === month(weeks[i - 1].startMs) ? String(new Date(startMs).getDate()) : dayLabel(startMs)
  ));
}

// Stable per-bar skeleton heights (deterministic so it doesn't twitch each frame).
const SKELETON_HEIGHTS = [42, 64, 38, 72, 50, 60, 46, 68];

/**
 * One week: its ring count above, a vertical log-stacked bar (height = rings vs
 * the person's best week), and its Monday's `label` below. The current week
 * is marked on the column: cyan count and date, and a full-brightness fill.
 */
function WeekBar({ week, label, maxRings, index, loading }) {
  const fillPct = loading
    ? SKELETON_HEIGHTS[index % SKELETON_HEIGHTS.length]
    : (maxRings > 0 ? (week.rings / maxRings) * 100 : 0);
  const fracs = loading ? [] : zoneFractions(week.zones);
  const current = week.current && !loading ? ' is-current' : '';
  return (
    <span className={`fitness-momentum__weekcol${current}`}>
      {/* A no-break space while loading keeps the count's line, so nothing reflows on hydrate. */}
      <span className={`fitness-momentum__weektop${current}`}>{loading ? '\u00a0' : week.rings.toLocaleString()}</span>
      <span className="fitness-momentum__weekbar" title={loading ? '' : `${week.rings.toLocaleString()} rings`}>
        <span
          className={`fitness-momentum__weekfill${loading ? ' is-placeholder' : ''}`}
          style={{ '--fill': `${fillPct.toFixed(1)}%` }}
        >
          {fracs.map(({ z, frac }) => (
            <span
              key={z}
              className="fitness-momentum__weekseg"
              style={{ height: `${(frac * fillPct).toFixed(2)}%`, background: ZONE_VAR[z] }}
            />
          ))}
        </span>
      </span>
      <span className={`fitness-momentum__weeklabel${current}`}>{label || '\u00a0'}</span>
    </span>
  );
}

/** A person's (or the household's) same-scale weekly bar chart. */
function WeekBars({ weeks, loading }) {
  const maxRings = Math.max(1, ...weeks.map((w) => w.rings));
  const labels = weekLabels(weeks);
  return (
    <span className="fitness-momentum__weeks">
      {weeks.map((w, i) => <WeekBar key={w.startMs ?? i} week={w} label={labels[i]} index={i} maxRings={maxRings} loading={loading} />)}
    </span>
  );
}

function Avatar({ id, name }) {
  const [failed, setFailed] = React.useState(false);
  const initials = (name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  if (failed || !id) return <span className="fitness-momentum__avatar fitness-momentum__avatar--fallback">{initials}</span>;
  return <img className="fitness-momentum__avatar" src={`/api/v1/static/img/users/${id}`} alt={name} onError={() => setFailed(true)} />;
}

/** The contests one person has won or leads this week, as the board draws them. */
export function gemsOf(contests, id) {
  return (contests ?? []).filter(c => (c.status === 'won' ? c.holderIds : c.status === 'pending' ? c.leaderIds : []).includes(id));
}

function Rail({ purse, name, onOpen }) {
  const words = purse.gems.map(c => `${c.status === 'won' ? 'Won' : 'Leading'} ${c.label}. `).join('');
  return <button type="button" className="fitness-momentum__rail" data-pad-default="2"
    aria-label={`${name}: ${purse.available} silver. ${purse.onTheWay ? `${purse.onTheWay.amount} more on the way. ` : ''}${words}Open weekly rewards`} onClick={onOpen}>
    <span className="fitness-momentum__silver">
      <CoinIcon metal="silver" size="1em" className="fitness-momentum__coin" />
      <span className="fitness-momentum__count">{purse.available}</span>
      {purse.onTheWay && <span className="fitness-momentum__onway"><IconHourglassHigh size="0.9em" />+{purse.onTheWay.amount}</span>}
    </span>
    <span className="fitness-momentum__gems" style={{ '--gems': purse.gems.length }}>
      {purse.gems.map(c => <span key={c.contestId} className={c.status === 'won' ? undefined : 'is-leading'}>
        <GemIcon size="1em" color={c.color || '#8193a8'} solid />
      </span>)}
    </span>
  </button>;
}

function Competition({ view: rosterView, error, learnerId, name, opener, onClose }) {
  const { personal, setBoardOpen } = useContext(FitnessRewardsContext);
  const verified = learnerId && personal?.view?.learnerId === learnerId;
  // One rider's board holds its own shape while it loads, never the family's first.
  const loading = Boolean(learnerId && !verified && personal?.loading);
  const view = verified ? personal.view : loading ? null : rosterView;
  const panel = useRef(null);
  const selected = useRef(null);
  const idle = useRef(null);
  const [detail, setDetail] = useState(null);
  const reset = () => {
    clearTimeout(idle.current);
    idle.current = setTimeout(onClose, 45000);
  };
  useLayoutEffect(() => {
    setBoardOpen?.(true);
    reset();
    return () => {
      setBoardOpen?.(false);
      clearTimeout(idle.current);
      opener.focus();
    };
  }, [opener, setBoardOpen]);
  useLayoutEffect(() => {
    const buttons = [...panel.current.querySelectorAll('button')];
    const { contest, goal } = selected.current ?? {};
    const previous = buttons.find(button => (contest && button.dataset.contest === contest)
      || (goal && button.dataset.goal === goal));
    const target = panel.current.querySelector('[data-back]') || (!detail && (previous || panel.current.querySelector('[data-contest]')));
    (target || buttons[0])?.focus();
  }, [detail, view?.learnerId]);

  const handleKey = key => {
    reset();
    const buttons = [...panel.current.querySelectorAll('button')];
    const active = document.activeElement;
    const direction = keyDirection(key);
    if (key === 'Escape' || key === 'Backspace') detail ? setDetail(null) : onClose();
    else if (key === 'Enter' || key === ' ') {
      if (buttons.includes(active)) active.click();
    } else if (direction || key === 'Tab') {
      const candidate = direction && nextInDirection(active.getBoundingClientRect(),
        buttons.filter(b => b !== active).map(item => ({ item, rect: item.getBoundingClientRect() })), direction);
      const step = direction === 'left' || direction === 'up' ? -1 : 1;
      (candidate || buttons[(buttons.indexOf(active) + step + buttons.length) % buttons.length])?.focus();
    } else return false;
    return true;
  };
  useGamepadKeys(true, handleKey);
  useEffect(() => {
    const keyDown = event => {
      if (handleKey(event.key)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', keyDown, true);
    return () => window.removeEventListener('keydown', keyDown, true);
  });
  return createPortal(<div role="dialog" aria-modal="true" aria-label="Fitness rewards"
    className="fitness-competition" ref={panel} onPointerDown={reset} onScroll={reset}>
    {!view && !loading ? <div className="economy-collection">
      <p role="status">Rewards unavailable</p>
      <footer className="ec-exits"><button type="button" onClick={onClose}>Close rewards</button></footer>
    </div> : <RewardCollection context="fitness" layout="competition" interaction="gamepad" sections={['wallet', 'goals', 'contests']}
      view={view} loading={loading} learner={{ id: learnerId, name }} error={verified ? personal.error : error} detail={detail} onDetailChange={next => { selected.current = next; setDetail(next); }}
      onBack={() => setDetail(null)} onClose={onClose} />}
  </div>, document.body);
}

/**
 * The foot before the standings are known: the same box as a rail (the coin over
 * a blank count), so the row's height holds when the real rail lands.
 */
function RailPlaceholder() {
  return (
    <span className="fitness-momentum__rail is-placeholder" aria-hidden="true">
      <span className="fitness-momentum__silver">
        <CoinIcon metal="silver" size="1em" className="fitness-momentum__coin" />
        <span className="fitness-momentum__count">{'\u00a0'}</span>
      </span>
      <span className="fitness-momentum__gems" />
    </span>
  );
}

/** This week's rings for one person, at the size of the name above it. */
function Hero({ rings, loading }) {
  if (loading) return <span className="fitness-momentum__hero fitness-momentum__hero--skel" aria-hidden="true" />;
  return (
    <span className="fitness-momentum__hero" aria-label={`${rings.toLocaleString()} rings this week`}>
      <RingIcon size="1em" />
      <span>{rings.toLocaleString()}</span>
    </span>
  );
}

/** Use the configured column and week counts when already known. */
export function MomentumShape() {
  const { roster, compareWeeks, householdLabel } = useFitnessScreen();
  const { loading, view, selectable = [] } = useContext(FitnessRewardsContext);
  const count = roster?.length || 4;
  const weeks = Array.from({ length: compareWeeks || 4 }, () => ({ rings: 0 }));
  return (
    <div className="fitness-momentum screen-surface" aria-hidden="true">
      <div className="fitness-momentum__headline">
        <span className="fitness-momentum__flame">🔥</span>
        <span className="fitness-momentum__house">{householdLabel || 'Your household'}</span>
        <span className="fitness-momentum__window">· this week</span>
        <span className="fitness-momentum__house-rings fitness-momentum__house-rings--skel" />
      </div>
      <div className="fitness-momentum__cards" style={{ '--cols': count }}>
        {Array.from({ length: count }, (_, n) => (
          <div key={n} className="fitness-momentum__card">
            <span className="fitness-momentum__who">
              <span className="fitness-momentum__face"><Skeleton circle className="fitness-momentum__avatar" /></span>
              <span className="fitness-momentum__name">{'\u00a0'}</span>
            </span>
            <Hero loading />
            <WeekBars weeks={weeks} loading />
            {(loading || view?.learners?.length || selectable.length) ? <RailPlaceholder /> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function FitnessMomentum() {
  const { roster } = useFitnessScreen();
  return <MomentumCards key={JSON.stringify(roster?.map(member => member.id))} />;
}

function MomentumCards() {
  // The 'sessions' source returns a wrapped object ({ sessions, total, ... }),
  // not a bare array (see FitnessSessionsWidget) — unwrap before computing.
  // A settled null means there are no sessions. Only a pending source waits.
  const { data: rawSessions, loading: fetching, failed } = useScreenDataState('sessions');
  const refetch = useScreenDataRefetch();
  const { view, error, scope, loading: reading, paused, selectable = [], selectRider } = useContext(FitnessRewardsContext);
  const sessionsKnown = rawSessions !== undefined || (!fetching && !failed);
  // The last good card for THIS week, painted until the fresh reads land. Another week's is dropped.
  const weekStart = mondayWeekStart();
  const cached = useMemo(() => readCache(CARD_CACHE_KEY, { version: CARD_CACHE_VERSION, week: weekStart }), [weekStart]);
  // A place is held for Silver only before the first answer. A refresh keeps the numbers it has.
  const reserveRails = reading && !view;
  const purseById = new Map();
  for (const row of view?.learners ?? []) {
    const available = row.learnerId === view.learnerId ? view.wallet?.available : row.available;
    if (Number.isFinite(available)) purseById.set(row.learnerId, { available, onTheWay: row.onTheWay ?? null, gems: gemsOf(view.contests, row.learnerId) });
  }
  const { roster, householdLabel, compareWeeks, zoneRingRates } = useFitnessScreen();
  const [board, setBoard] = useState(null);
  const openBoard = (event, learnerId) => {
    selectRider?.(learnerId);
    setBoard({ scope, learnerId, opener: event.currentTarget });
  };
  const showBoard = board && board.scope === scope && (view || selectable.includes(board.learnerId)) && !paused;
  useEffect(() => {
    if (board && !showBoard) setBoard(null);
  }, [board, showBoard]);
  // Today's reward episode: a TV badge on the child's card opens the flow (one, at the root).
  const [reward, setReward] = useState(null); // null closed, else { id, name }
  const rewardKeys = useRef(null);
  useGamepadKeys(reward != null, key => rewardKeys.current?.(key));

  // Short, family-friendly names via the device-agnostic resolver ("Dad" etc.).
  const nameById = useMemo(() => {
    const map = new Map();
    for (const u of (roster || [])) {
      map.set(u.id, resolveUserDisplayName(u, { preferGroupLabels: true }).displayName);
    }
    return map;
  }, [roster]);

  const fresh = useMemo(
    () => computeMomentum(
      Array.isArray(rawSessions) ? rawSessions : (rawSessions?.sessions || []),
      roster,
      { householdLabel, compareWeeks, zoneRingRates },
    ),
    [rawSessions, roster, householdLabel, compareWeeks, zoneRingRates],
  );
  // Never substitute another roster's cards, including during a rosterless start.
  const fromCache = !sessionsKnown && fresh.members.length > 0 &&
    cached?.data?.members?.length === fresh.members.length &&
    fresh.members.every((member, i) => cached.data.members[i].id === member.id);
  const data = fromCache ? cached.data : fresh;
  const known = sessionsKnown || fromCache;
  const rows = Array.isArray(rawSessions) ? rawSessions : rawSessions?.sessions;
  const outcome = dataOutcome({
    data: known ? data : null, error: failed, loading: fetching,
    isEmpty: () => !fromCache && !rows?.length,
  });

  // Retain ring history only. Economy owns the authorized, in-memory snapshot.
  useEffect(() => {
    if (sessionsKnown && fresh.members.length) {
      writeCache(CARD_CACHE_KEY, { data: fresh }, { version: CARD_CACHE_VERSION, week: weekStart });
    }
  }, [sessionsKnown, fresh, weekStart]);

  // What the cards showed, whenever that changed: a number that goes missing can be traced to its cause.
  const shown = JSON.stringify({
    source: sessionsKnown ? 'fresh' : (fromCache ? 'cache' : 'placeholder'),
    members: data.members.length,
    householdRings: data.household.rings,
    weekStartMs: data.household.weekStartMs,
  });
  useEffect(() => { logger.info('momentum.render', JSON.parse(shown)); }, [shown]);
  const { household, members } = data;
  const rewards = useRewardEpisodes(members.map((m) => m.id));

  const hasRail = (id) => purseById.has(id) || reserveRails || (selectable.includes(id) && !paused);
  const anyRail = members.some((m) => hasRail(m.id));
  const anyActive = household.weeks.some((w) => w.rings > 0);

  const cards = (
    <div className="fitness-momentum screen-surface">
      <div className="fitness-momentum__headline">
        <span className="fitness-momentum__flame">🔥</span>
        <span className="fitness-momentum__house">{household.label}</span>
        <span className="fitness-momentum__window">· this week</span>
        {/* The empty-state, once we KNOW there's no data (never during load). It sits in the
            headline's own line, so it never pushes the cards down when the read lands. */}
        {!anyActive && (
          <span className="fitness-momentum__zero">Let’s get moving — no rings yet this week.</span>
        )}
        <span className="fitness-momentum__house-rings" title="Household rings this week">
          <RingIcon size="1.1em" spin="once" label={`${household.rings} household rings this week`} />
          <span>{household.rings.toLocaleString()}</span>
        </span>
        {view && !paused && (
          <button type="button" className="fitness-momentum__gems-chip" onClick={openBoard} aria-label="Open weekly rewards">
            <GemIcon size="1em" color="#19dff5" solid /> Fitness rewards
          </button>
        )}
      </div>


      {/* --cols lets the stylesheet size everything to one person's column. */}
      <div className="fitness-momentum__cards" style={{ '--cols': Math.max(1, members.length) }}>
        {/* Every card is the same height. One without a wallet has an empty foot, unless nobody has one. */}
        {members.map((m) => (
          <div key={m.id} className="fitness-momentum__card">
            {/* The name is a tag over the avatar's lower edge. */}
            <span className="fitness-momentum__who">
              <span className="fitness-momentum__face">
                <Avatar id={m.avatarId} name={m.name} />
                <RewardEpisodeBadge
                  status={rewards.byChild[m.id]}
                  name={nameById.get(m.id) || m.name}
                  onOpen={() => setReward({ id: m.id, name: nameById.get(m.id) || m.name, status: rewards.byChild[m.id] })}
                />
              </span>
              <span className="fitness-momentum__name">{nameById.get(m.id) || m.name}</span>
            </span>
            <Hero rings={m.rings} />
            <WeekBars weeks={m.weeks} />
            {purseById.has(m.id)
              ? <Rail purse={purseById.get(m.id)} name={nameById.get(m.id) || m.name} onOpen={event => openBoard(event, selectable.includes(m.id) ? m.id : null)} />
              : reserveRails ? <RailPlaceholder /> : selectable.includes(m.id) && !paused && (
                <button type="button" className="fitness-momentum__rail" aria-label={`Open rewards for ${m.name}`}
                  onClick={event => openBoard(event, m.id)}>
                  <CoinIcon metal="silver" size="1em" className="fitness-momentum__coin" />
                  <span className="fitness-momentum__gems" /></button>
              )}
            {anyRail && !hasRail(m.id) && <span className="fitness-momentum__rail is-empty" aria-hidden="true" />}
          </div>
        ))}
      </div>
      {showBoard && <Competition learnerId={board.learnerId} name={nameById.get(board.learnerId)} view={view} error={error} opener={board.opener} onClose={() => setBoard(null)} />}
      {/* The status is the one the badge showed when tapped: a poll landing mid-flow never re-mounts it. */}
      {reward && (
        <RewardEpisodeFlow
          child={reward}
          status={reward.status}
          keyRef={rewardKeys}
          onClose={() => { setReward(null); void rewards.refresh(); }}
        />
      )}
    </div>
  );
  return (
    <DataSlot componentId="FitnessMomentum" regionId="sessions" name="weekly rings" className="fitness-momentum-slot"
      outcome={outcome} placeholder={MomentumShape} empty={cards} onRetry={() => refetch('sessions')}
      refreshing={known && fetching} refreshFailed={known && failed}>
      {cards}
    </DataSlot>
  );
}
