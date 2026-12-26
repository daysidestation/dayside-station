import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@mantine/core';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { AREAS, AreaChoice } from '../Household/ScreensIndex.jsx';
import { areaLevel } from './words.js';
import { MODEL_KEPT_MS } from './usePolicyEditing.js';

const PAIRING = 'api/v1/admin/access/workloads/';
const SCREENS_PAGE = '/admin/household/screens';
const labelOf = id => AREAS[id]?.label ?? id;
const plural = (count, one) => `${count.toLocaleString()} ${count === 1 ? one : one + 's'}`;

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
  const stops = lost ? `${plural(lost, 'API')} it can call today will be closed to it.` : null;
  if (change.kind === 'gains') return { text: `It gains ${labelOf(change.id)}, ${change.act ? 'to look at and to use' : 'to look at only'}.`, detail: [look, change.act ? act : null].filter(Boolean).join('. ') };
  if (change.kind === 'loses') return { text: `It loses ${labelOf(change.id)}.`, detail: stops };
  if (change.kind === 'more') return { text: `People can use ${labelOf(change.id)} on it, where they could only look.`, detail: act };
  return { text: `${labelOf(change.id)} becomes look only.`, detail: stops };
}

const REFUSED = 'The server refused this change, and nothing was saved. Changing a screen takes an administrator’s own sign-in; once Enforce is on, the installation owner’s, from the last five minutes. It is also refused when the screen is no longer paired.';
const FAILED = {
  400: 'The server did not accept these areas. Nothing was saved.',
  401: 'The sign-in has ended. Sign in again to change this screen. Nothing was saved.',
  403: REFUSED,
  409: 'This screen was changed somewhere else while this was open. Its areas have been read again and nothing was saved. Make the change again.',
};

/** Why the areas cannot be changed from this page, or null when they can. */
function lockOf({ data, mode, list }) {
  if (!data.paired) return { text: 'This screen is not paired, so it has no areas. It is paired, with its areas, on the Screens page.' };
  if (mode === 'off') return { text: 'The station is in Off, so nothing is changed from the Access view. Switch to Warn on the Overview, or change this screen on the Screens page.' };
  if (!list) return null;
  if (list.status === 401) return { text: 'Sign in as an administrator to change this screen’s areas.' };
  if (list.status === 403) return { text: 'This sign-in cannot change a screen’s areas. It takes an administrator who has signed in; the house network alone is not enough.' };
  if (list.status === 404) return { text: 'This station does not offer its pairing records to Admin, so the areas cannot be changed from here.' };
  if (list.status) return { retry: true, text: 'The pairing record could not be read just now, so the areas cannot be changed from here. Nothing was changed.' };
  if (!list.row?.paired) return { retry: true, text: 'The pairing record does not list this screen as paired, so its areas cannot be changed from here.' };
  return null;
}

/**
 * A screen's areas, and one change to them at a time. The areas live in the
 * screen's pairing record, not in the access policy: the change goes to the
 * pairing route, after the same review every other edit has.
 */
export function useScreenAreas({ data, mode, onChanged, enabled = true }) {
  const [list, setList] = useState(null);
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
  if (!data) return null;

  const lock = lockOf({ data, mode, list });
  // The pairing record answers at once; the page's own copy follows a few seconds after a change.
  const areas = list?.row?.paired ? list.row.areas : data.areas;
  const changes = draft ? areaChanges(areas, draft) : [];

  async function save() {
    setBusy(true);
    let status = 0, body = null;
    const before = areas;
    try {
      const response = await daysideApiResponse(PAIRING + 'areas', { method: 'POST', data: { screenId: data.id, areas: draft, expectedVersion: list.row.version } });
      status = response.status;
      if (response.ok) body = await response.json();
    } catch { /* Said as unreachable below. */ }
    if (!alive.current) return;
    setBusy(false);
    setReviewing(false);
    setDraft(null);
    if (body) {
      setList(now => ({ ...now, row: { ...now.row, ...body } }));
      setNotice({ done: true, before, text: `Published. It may now show ${body.areas.map(row => `${labelOf(row.id)}${row.act ? '' : ' (look only)'}`).join(', ')}. The screen follows within a minute.` });
      onChanged?.();
      clearTimeout(later.current);
      later.current = setTimeout(() => onChanged?.(), MODEL_KEPT_MS);
      return;
    }
    setNotice({ text: FAILED[status] ?? (status ? 'The server could not save this change just now. Nothing was changed.' : 'The server could not be reached. Nothing was changed.') });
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
    blocked: !draft.length ? 'A paired screen keeps at least one area. To take them all away, unpair it on the Screens page.' : null,
  } : null };
  return { done, dock: {
    state: 'review', busy, title: `Change what ${data.label ?? data.id} may show`,
    what: changes.map(change => changeLine(change, data, draft)),
    who: <p>This screen, and whoever stands at it. Nobody’s roles change.</p>,
    when: <p>At once: publishing changes the screen’s pairing record, and the screen follows within a minute. It does not need to be paired again.
      {mode === 'warn' ? ' The old checks still answer the screen, so nothing is refused; warnings use the new areas.' : ''}</p>,
    onCommit: state.save, onCancel: state.back,
  } };
}

/**
 * The rows of a screen's "Gets access through": one for each area, with what
 * people may do in it. In Edit the rows give way to the choice of areas.
 */
export default function ScreenAreas({ state, edit = false }) {
  const { data, list, lock, areas, draft, busy } = state;
  return <>
    {lock && data.paired && <p className="access__lock">{lock.text}
      {lock.retry && <> <Button size="compact-xs" variant="default" onClick={state.retry}>Retry</Button></>}</p>}
    {edit && draft ? <div className="access__form access__form--areas">
      <AreaChoice areas={list.all} value={draft} onChange={state.setDraft} disabled={busy || state.reviewing} />
    </div> : areas.length ? <ul className="access-through">{areas.map(row => <li key={row.id} className="access-through__row">
      <span className="access-through__label">Area</span>
      <span className="access-through__value"><b className="access-through__name">{labelOf(row.id)}</b>
        {labelOf(row.id) !== row.id && <span className="access__id access__named-id">{row.id}</span>}</span>
      <span className="access-through__state">{areaLevel(row.act) === 'use' ? 'look and use' : 'look'}</span>
    </li>)}</ul> : data.paired ? <p className="access__none">No areas. It opens only what every paired screen opens.</p>
      : <p className="access__none">Not paired, so it has no areas. It is paired, with its areas, on the <Link to={SCREENS_PAGE}>Screens page</Link>.</p>}
    {data.paired && <p className="access__row-note">Pairing a screen again, replacing it and unpairing it are on the <Link to={SCREENS_PAGE}>Screens page</Link>.</p>}
  </>;
}
