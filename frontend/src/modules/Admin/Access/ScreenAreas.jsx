import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@mantine/core';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { AREAS, AreaChoice } from '../Household/ScreensIndex.jsx';
import { isRefusal } from './accessLock.js';
import { useAccessShell, useRefusedRead } from './accessShell.js';
import { COMMON, SCREEN } from './words.js';

const PAIRING = 'api/v1/admin/access/workloads/';
const SCREENS_PAGE = '/admin/household/screens';
const labelOf = id => AREAS[id]?.label ?? id;

/**
 * What a new choice of areas does to a screen, one entry for each area that
 * moves: `gains` and `loses` an area, or `more` and `less` for an area it keeps
 * where people may now use it, or only look.
 */
export function areaChanges(before = [], after = []) {
  const was = new Map(before.map(row => [row.id, row.act]));
  const will = new Map(after.map(row => [row.id, row.act]));
  return [
    ...after.filter(row => !was.has(row.id)).map(row => ({ id: row.id, kind: 'gains', act: row.act })),
    ...after.filter(row => was.has(row.id) && was.get(row.id) !== row.act).map(row => ({ id: row.id, kind: row.act ? 'more' : 'less', act: row.act })),
    ...before.filter(row => !will.has(row.id)).map(row => ({ id: row.id, kind: 'loses', act: row.act })),
  ];
}

/** The APIs the screen can call today that a change takes away, counted from the page's own lists. */
export function taken(data, change, after = []) {
  if (change.kind === 'gains' || change.kind === 'more') return 0;
  // One API can be opened by two areas: it is closed only when nothing the screen keeps still opens it.
  const stays = row => row.via?.area === 'any' || after.some(area => area.id === row.via?.area && (row.via.kind !== 'act' || area.act));
  const rows = (data.services ?? []).flatMap(group => group.operations);
  const kept = new Set(rows.filter(stays).map(row => row.id));
  return new Set(rows.filter(row => row.via?.area === change.id && !stays(row) && !kept.has(row.id)).map(row => row.id)).size;
}

function changeLine(change, data, after) {
  const { look, act } = AREAS[change.id] ?? {};
  const lost = taken(data, change, after);
  const stops = lost ? SCREEN.closes(lost) : null;
  if (change.kind === 'gains') return { text: SCREEN.gains(labelOf(change.id), change.act), detail: [look, change.act ? act : null].filter(Boolean).join('. ') };
  if (change.kind === 'loses') return { text: SCREEN.loses(labelOf(change.id)), detail: stops };
  if (change.kind === 'more') return { text: SCREEN.more(labelOf(change.id)), detail: act };
  return { text: SCREEN.less(labelOf(change.id)), detail: stops };
}


/** Why the areas cannot be changed from this page, or null when they can. */
function lockOf({ data, mode, list }) {
  if (!data.paired) return { text: SCREEN.lock.notPaired };
  if (mode === 'off') return { text: SCREEN.lock.off };
  if (!list) return null;
  if (list.status === 401) return { text: SCREEN.lock.signIn };
  if (list.status === 403) return { text: SCREEN.lock.notAdmin };
  if (list.status === 404) return { text: SCREEN.lock.notOffered };
  if (list.status) return { retry: true, text: SCREEN.lock.unread };
  if (!list.row?.paired) return { retry: true, text: SCREEN.lock.notListed };
  return null;
}

// The server's summary keeps the pairing records this long, and is not told when one changes.
const PAIRING_KEPT_MS = 5500;

/**
 * A screen's areas, and one change to them at a time. The areas live in the
 * screen's pairing record, not in the access policy: the change goes to the
 * pairing route, after the same review every other edit has.
 */
export function useScreenAreas({ data, mode, onChanged, enabled = true }) {
  const { lock: shared, write, openings } = useAccessShell();
  const [list, setList] = useState(null);
  useRefusedRead(list);
  const [draft, setDraft] = useState(null);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const later = useRef(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; clearTimeout(later.current); }, []);
  const id = data?.id ?? null;

  const read = useCallback(async () => {
    let next = { status: 503 };
    try {
      const response = await daysideApiResponse(PAIRING + 'screens', { method: 'POST', data: {} });
      if (response.ok) {
        const body = await response.json();
        next = { all: body.areas ?? [], row: (body.screens ?? []).find(row => row.id === id) ?? null };
      } else next = { status: response.status };
    } catch { /* Said as unreadable below. */ }
    if (alive.current) setList(next);
  }, [id]);
  const wanted = enabled && Boolean(data?.paired) && mode != null && mode !== 'off';
  useEffect(() => { if (wanted) void read(); }, [wanted, read]);
  // Refused, and Retry opened Access again: asked once more, as every other read is.
  const seen = useRef(openings);
  useEffect(() => {
    if (seen.current === openings) return;
    seen.current = openings;
    if (wanted && isRefusal(list?.status)) void read();
  }, [openings]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return null;

  const lock = shared ?? lockOf({ data, mode, list });
  // The pairing record answers at once; the page's own copy follows a few seconds after a change.
  const areas = list?.row?.paired ? list.row.areas : data.areas;
  const changes = draft ? areaChanges(areas, draft) : [];

  async function save() {
    setBusy(true);
    const before = areas;
    const { status, ok, body: answer } = await write(PAIRING + 'areas', { screenId: data.id, areas: draft, expectedVersion: list.row.version });
    const body = ok ? answer : null;
    if (!alive.current) return;
    setBusy(false);
    setReviewing(false);
    // A refusal keeps the choice: it can be reviewed again once Access is open.
    if (status !== 401 && status !== 403) setDraft(null);
    if (body) {
      setList(now => ({ ...now, row: { ...now.row, ...body } }));
      setNotice({ done: true, before, text: SCREEN.published(body.areas.map(row => (row.act ? labelOf(row.id) : SCREEN.lookOnly(labelOf(row.id))))) });
      onChanged?.();
      clearTimeout(later.current);
      later.current = setTimeout(() => onChanged?.(), PAIRING_KEPT_MS);
      return;
    }
    setNotice({ text: SCREEN.failed[status] ?? (status ? COMMON.notSavedUnchanged : COMMON.unreachableUnchanged) });
    if (status === 409) { void read(); onChanged?.(); }
  }
  return {
    data, mode, list, lock, areas, draft, changes, reviewing, busy, notice,
    /** True when the header may offer Edit: the pairing record is read and nothing stands in the way. */
    can: Boolean(data.paired && !lock && list?.row),
    retry() { setList(null); void read(); },
    start() { setNotice(null); setDraft(areas); },
    setDraft,
    review() { setNotice(null); setReviewing(true); },
    back() { setReviewing(false); },
    cancel() { setReviewing(false); setDraft(null); },
    dismiss() { setNotice(null); },
    /** Puts the areas back as they were before the last publish, through the same review. */
    undo() { if (notice?.before) { setDraft(notice.before); setNotice(null); setReviewing(true); } },
    save,
  };
}

/** A change of areas, as the review dock shows it, and what the last one did. */
export function areasChange(state) {
  if (!state) return { dock: null, done: null };
  const { data, mode, draft, changes, reviewing, busy, notice } = state;
  const done = notice?.done && !draft ? { text: notice.text, onUndo: notice.before?.length ? state.undo : null } : null;
  if (notice && !notice.done && !reviewing) return { done, dock: { state: 'failed', text: notice.text, onDismiss: state.dismiss } };
  if (!draft) return { done, dock: null };
  if (!reviewing) return { done, dock: changes.length || !draft.length ? {
    state: 'pending', count: changes.length, onReview: state.review, onCancel: state.cancel,
    blocked: !draft.length ? SCREEN.keepsOne : null,
  } : null };
  const who = <p>{SCREEN.who}</p>;
  const when = <p>{SCREEN.when}{mode === 'warn' ? ` ${SCREEN.whenWarn}` : ''}</p>;
  return { done, dock: {
    state: 'review', busy, title: SCREEN.title(data.label ?? data.id),
    what: changes.map(change => changeLine(change, data, draft)),
    who, when, onCommit: state.save, onCancel: state.back,
  } };
}

/**
 * The rows of a screen's "Gets access through": one for each area, with what
 * people may do in it. In Edit the rows give way to the choice of areas.
 */
export default function ScreenAreas({ state, edit = false }) {
  const { data, list, lock, areas, draft, busy } = state;
  return <>
    {lock?.text && !lock.kept && data.paired && <p className="access__lock">{lock.text}
      {lock.retry && <> <Button size="compact-xs" variant="default" onClick={state.retry}>{COMMON.retry}</Button></>}</p>}
    {edit && draft && <div className="access__form access__form--areas">
      <AreaChoice areas={list.all} value={draft} onChange={state.setDraft} disabled={busy || state.reviewing || Boolean(lock)} />
    </div>}
    {!(edit && draft) && areas.length > 0 && <ul className="access-through">{areas.map(row => <li key={row.id} className="access-through__row">
      <span className="access-through__label">{SCREEN.area}</span>
      <span className="access-through__value"><b className="access-through__name">{labelOf(row.id)}</b>
        {labelOf(row.id) !== row.id && <span className="access__id access__named-id">{row.id}</span>}</span>
      <span className="access-through__state">{SCREEN.level(row.act)}</span>
    </li>)}</ul>}
    {!(edit && draft) && !areas.length && data.paired && <p className="access__none">{SCREEN.noAreas}</p>}
    {!(edit && draft) && !areas.length && !data.paired && <p className="access__none">{SCREEN.notPaired} {SCREEN.pairedOn} <Link to={SCREENS_PAGE}>{SCREEN.screensPage}</Link>.</p>}
    {data.paired && <p className="access__row-note">{SCREEN.pairingOn} <Link to={SCREENS_PAGE}>{SCREEN.screensPage}</Link>.</p>}
  </>;
}
