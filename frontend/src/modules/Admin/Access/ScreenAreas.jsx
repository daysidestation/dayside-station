import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@mantine/core';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { AREAS, AreaChoice } from '../Household/ScreensIndex.jsx';
import { PagedRows } from './EntityPage.jsx';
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
  if (mode === 'off') return { text: 'The station is in Off, so nothing is changed from the Access view. Switch to Warn on the Access overview, or change this screen on the Screens page.' };
  if (!list) return null;
  if (list.status === 401) return { text: 'Sign in as an administrator to change this screen’s areas.' };
  if (list.status === 403) return { text: 'This sign-in cannot change a screen’s areas. It takes an administrator who has signed in; the house network alone is not enough.' };
  if (list.status === 404) return { text: 'This station does not offer its pairing records to Admin, so the areas cannot be changed from here.' };
  if (list.status) return { retry: true, text: 'The pairing record could not be read just now, so the areas cannot be changed from here. Nothing was changed.' };
  if (!list.row?.paired) return { retry: true, text: 'The pairing record does not list this screen as paired, so its areas cannot be changed from here.' };
  return null;
}

/**
 * A shared screen's areas, and the control that changes them. The areas live in
 * the screen's pairing record, not in the access policy: the change goes to the
 * pairing route, after a review that says what the screen gains and loses.
 */
export default function ScreenAreas({ data, model, onChanged }) {
  const mode = model?.mode ?? null;
  const [list, setList] = useState(null);
  const [draft, setDraft] = useState(null);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const later = useRef(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; clearTimeout(later.current); }, []);

  const read = useCallback(async () => {
    let next = { status: 503 };
    try {
      const response = await daysideApiResponse(PAIRING + 'screens', { method: 'POST', data: {} });
      if (response.ok) {
        const body = await response.json();
        next = { all: body.areas ?? [], row: (body.screens ?? []).find(row => row.id === data.id) ?? null };
      } else next = { status: response.status };
    } catch { /* Said as unreadable below. */ }
    if (alive.current) setList(next);
  }, [data.id]);
  const wanted = data.paired && mode !== null && mode !== 'off';
  useEffect(() => { if (wanted) void read(); }, [wanted, read]);

  const lock = lockOf({ data, mode, list });
  // The pairing record answers at once; the page's own copy follows a few seconds after a change.
  const areas = list?.row?.paired ? list.row.areas : data.areas;
  const changes = draft ? areaChanges(areas, draft) : [];

  async function save() {
    setBusy(true);
    let status = 0, body = null;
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
      setNotice({ done: true, text: `Saved. ${data.label ?? data.id} may now show ${body.areas.map(row => `${labelOf(row.id)}${row.act ? '' : ' (look only)'}`).join(', ')}. The screen follows within a minute.` });
      onChanged?.();
      clearTimeout(later.current);
      later.current = setTimeout(() => onChanged?.(), MODEL_KEPT_MS);
      return;
    }
    setNotice({ text: FAILED[status] ?? (status ? 'The server could not save this change just now. Nothing was changed.' : 'The server could not be reached. Nothing was changed.') });
    if (status === 409) { void read(); onChanged?.(); }
  }

  return <>
    <PagedRows rows={areas} label="areas" none={data.paired ? 'No areas. It opens only what every paired screen opens.' : 'none'}
      textOf={row => `${row.id} ${labelOf(row.id)}`}
      renderRow={row => <li key={row.id}>
        <span className="access__row-main"><span className="access__id">{row.id}</span>
          {labelOf(row.id) !== row.id && <span className="access__row-note">{labelOf(row.id)}</span>}</span>
        <span className="access__row-why">{row.act ? 'may view and act' : 'may view'}</span>
      </li>} />
    {notice && !reviewing && <div className={`access__review access__review--${notice.done ? 'done' : 'problem'}`} role={notice.done ? 'status' : 'alert'}>
      <p>{notice.text}</p>
      {notice.done ? <p className="access__row-note">The lists on this page follow within a few seconds.</p>
        : <div className="access__actions"><Button size="xs" variant="default" onClick={() => setNotice(null)}>Close</Button></div>}
    </div>}
    {lock && <p className="access__lock">{lock.text}
      {lock.retry && <> <Button size="compact-xs" variant="default" onClick={() => { setList(null); void read(); }}>Retry</Button></>}</p>}
    {reviewing ? <section className="access__review" aria-label="Review the change">
      <h3>Change what {data.label ?? data.id} may show</h3>
      <ul className="access__review-lines">{changes.map(change => {
        const line = changeLine(change, data, draft);
        return <li key={change.id}><span>{line.text}</span>{line.detail && <span className="access__review-detail">{line.detail}</span>}</li>;
      })}</ul>
      <p className="access__review-after">Saving changes the screen’s pairing record at once, and the screen follows within a minute. It does not need to be paired again.
        {mode === 'warn' ? ' Today’s checks still answer the screen, so nothing is blocked; warnings judge it by the new areas.' : ''}</p>
      <div className="access__actions">
        <Button size="sm" loading={busy} onClick={save}>Save areas</Button>
        <Button size="sm" variant="subtle" disabled={busy} onClick={() => setReviewing(false)}>Back</Button>
      </div>
    </section> : draft ? <div className="access__form access__form--areas">
      <AreaChoice areas={list.all} value={draft} onChange={setDraft} disabled={busy} />
      {!draft.length && <p className="access__row-note">A paired screen keeps at least one area. To take them all away, unpair it on the Screens page.</p>}
      <div className="access__actions">
        <Button size="sm" variant="default" disabled={!draft.length || !changes.length} onClick={() => { setNotice(null); setReviewing(true); }}>Review changes</Button>
        <Button size="sm" variant="subtle" onClick={() => setDraft(null)}>Cancel</Button>
      </div>
    </div> : <div className="access__actions access__actions--areas">
      {data.paired && <Button size="xs" variant="default" disabled={Boolean(lock) || !list?.row} onClick={() => { setNotice(null); setDraft(areas); }}>Change areas</Button>}
      <span className="access__row-note">Pairing a screen, replacing it and unpairing it are on the <Link to={SCREENS_PAGE}>Screens page</Link>.
        Its settings as a device are on <Link to={`/admin/household/devices/${encodeURIComponent(data.id)}`}>its device page</Link>.</span>
    </div>}
  </>;
}
