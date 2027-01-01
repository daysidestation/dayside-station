import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React, { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, NativeSelect, SegmentedControl, UnstyledButton } from '@mantine/core';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, HISTORY_PATH } from './accessLinks.js';
import { AccessProblem, EditSlot, EntityLink, Section, spells } from './EntityPage.jsx';
import { EditingLock, ReviewDock, policyChange } from './ChangeReview.jsx';
import { COMMON, GROUP, HEADING, HISTORY, KIND, LOG_NAME, VERB, capital, momentWords } from './words.js';
import { useAccessRead } from './useAccessModel.js';
import { usePolicyEditing } from './usePolicyEditing.js';
import { groupName } from './groups.js';
import './Access.scss';

export const whenSaved = at => momentWords(at);

/** What one saved revision was, from what the history records about it. */
export function describeRevision(row) {
  if (row.kind === 'membership') {
    const what = row.change === 'handover' ? HISTORY.handedOver(row.actor, row.person)
      : HISTORY.placeMade(row.person, row.to === 'admin' ? 'admin' : 'member', row.actor);
    if (row.failed) return HISTORY.notMade(what);
    if (row.incomplete) return HISTORY.notClean(what);
    return what + '.';
  }
  if (row.kind !== 'published') return HISTORY.authorized;
  if (row.sourceRevision !== undefined) return HISTORY.restored(row.sourceRevision);
  if (row.note) return HISTORY.notes[row.note] ?? row.note;
  return row.affectedCount ? HISTORY.changedFor(row.affectedCount) : HISTORY.changedNobody;
}

/** What a change was, in the server's words. It puts an id after every name; one that only spells the name again is left out. */
export function sentenceOf(row) {
  if (!row.sentence) return describeRevision(row);
  return (row.entities ?? []).filter(entry => entry.label && spells(entry.label, entry.id))
    .reduce((text, entry) => text.replaceAll(HISTORY.named(entry.label, entry.id), entry.label), row.sentence);
}

/** The rows of the history that are about one entity, as far as the history records it. */
export function changesFor(kind, id, history = [], { permission = null } = {}) {
  const about = kind === 'person' ? row => row.kind === 'membership' && (row.person === id || row.actor === id && row.change === 'handover')
    : kind === 'permission' ? row => (row.actions ?? []).includes(id)
      : kind === 'operation' && permission ? row => (row.actions ?? []).includes(permission) : () => false;
  return [...history].filter(about).sort((a, b) => b.at - a.at);
}

const CHANGES_SHOWN = 5;
// What the history is asked about: an API or a view is changed by changing its permission.
const ASKED = { person: 'person', role: 'role', screen: 'screen', group: 'group', permission: 'permission', operation: 'permission' };

/**
 * "Changes", the last part of an entity's page: the saved changes that touched
 * it, newest first, in the server's words, and the way to all of it. The
 * server is asked for this entity's rows. Only where it has no such address
 * (404) the page falls back to what the whole history records by person or
 * permission: a refusal is shown as one, and nothing wider is asked for.
 */
export function EntityChanges({ kind, id, history = undefined, permission = null }) {
  const about = kind === 'operation' ? permission : id;
  const query = ASKED[kind] && about ? new URLSearchParams({ kind: ASKED[kind], id: about }) : null;
  const asked = useAccessRead(query ? `${ACCESS_API}/history?${query}` : null, LOG_NAME.history);
  const missing = asked.error?.status === 404;
  const older = missing || (ASKED[kind] && !about);
  // Only an older server leaves the page to read the whole history for itself.
  const own = useAccessRead(missing && kind !== 'group' && history === undefined ? ACCESS_API : null, LOG_NAME.policy);
  const rows = asked.data?.history ?? (older ? changesFor(kind, id, history ?? own.data?.history ?? [], { permission }) : []);
  const unread = asked.error && !asked.data;
  // The rows of a group are in no older answer, so one that could not be read is not "none".
  const groupUnread = kind === 'group' && unread && asked.error.status !== 401 && asked.error.status !== 403;
  const failed = groupUnread ? null : missing ? (history === undefined && !own.data ? own : null) : unread ? asked : null;
  return <Section title={HEADING.changes} aside={<Link className="access__section-link" to={query && !older ? `${HISTORY_PATH}?${query}` : HISTORY_PATH}>{HISTORY.title}</Link>}>
    {failed?.error && <AccessProblem error={failed.error} what={capital(COMMON.thing.history)} onRetry={failed.reload} />}
    {rows.length > 0 && <ul className="access__rows access__rows--changes">{rows.slice(0, CHANGES_SHOWN).map(row => <li key={row.receipt}>
      <span className="access__row-main"><span className="access__revision">{row.kind === 'membership' ? HISTORY.place : HISTORY.revision(row.newRevision ?? row.revision)}</span>
        <span className="access__row-note">{whenSaved(row.at)}</span></span>
      <span className="access__row-why">{sentenceOf(row)}</span>
    </li>)}</ul>}
    {rows.length > CHANGES_SHOWN && <p className="access__row-note">{HISTORY.earlier(rows.length - CHANGES_SHOWN)}</p>}
    {groupUnread && <p className="access__none">{GROUP.changesUnread}</p>}
    {!rows.length && !failed && (asked.data || (older && kind !== 'group')) && <p className="access__none">{HISTORY.noneFor[kind] ?? HISTORY.noneFor.other}</p>}
  </Section>;
}

const numberOf = row => (row.kind === 'published' ? row.newRevision : row.revision);
const dayOf = at => { const day = new Date(at); return new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime(); };
const DAY = 24 * 3600_000;
function dayWord(day, now = Date.now()) {
  const today = dayOf(now);
  if (day === today) return HISTORY.today;
  if (day === today - DAY) return HISTORY.yesterday;
  return new Date(day).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
const timeOf = at => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const FILTERED = ['person', 'role', 'screen', 'group'];
const WORD_OF = { ...KIND, group: { one: GROUP.one, many: GROUP.many } };
/** What an entity of a change is called. The server has one label for every group, so a group's name is read from its id. */
const labelOf = entry => (entry.kind === 'group' ? groupName(entry.id) ?? entry.id : entry.label ?? entry.id);
/** Whether a change touched the entity asked about. A permission is matched by the changes that name it. */
const touches = (row, kind, id) => (kind === 'permission' ? (row.actions ?? []).includes(id)
  : (row.entities ?? []).some(entry => entry.kind === kind && (!id || entry.id === id)));

/** What one change did, beside the list: what it changed, for whom, and the one place a revision is restored from. */
function ChangeDetail({ row, editing }) {
  const { policy } = editing;
  const number = numberOf(row);
  const revision = row.kind === 'published';
  const current = revision && number === policy.revision;
  const actions = row.actions ?? [];
  const entities = (row.entities ?? []).filter(entry => FILTERED.includes(entry.kind));
  return <article className="access-history__detail" aria-label={HISTORY.about}>
    <p className="access-history__when">{whenSaved(row.at)}</p>
    <h2>{row.kind === 'membership' ? HISTORY.place : HISTORY.revision(number)}{current && <em className="access__flag">{HISTORY.current}</em>}</h2>
    <p className="access-history__sentence">{sentenceOf(row)}</p>
    {revision && row.affectedCount != null && <p className="access-history__who">{HISTORY.whoFor(row.affectedCount)}</p>}
    {entities.length > 0 && <ul className="access-history__entities">{entities.map(entry => <li key={`${entry.kind}:${entry.id}`}>
      <span className="access-history__entity-kind">{WORD_OF[entry.kind].one}</span><EntityLink kind={entry.kind} id={entry.id} mono={false}>{labelOf(entry)}</EntityLink>
    </li>)}</ul>}
    {revision && <>
      <h3>{HISTORY.changed}<span className="access__count">{actions.length}</span></h3>
      {actions.length ? <ul className="access-history__actions">{actions.map(id => <li key={id}><EntityLink kind="permission" id={id} /></li>)}</ul>
        : <p className="access__none">{HISTORY.changedNone}</p>}
    </>}
    <div className="access-history__restore">
      {!revision && <p className="access__job">{HISTORY.placeNote}</p>}
      {revision && current && <p className="access__job">{HISTORY.isCurrent}</p>}
      {revision && !current && <>
        <Button size="xs" variant="default" disabled={Boolean(editing.lock) || editing.held}
          onClick={() => editing.review({ kind: 'restore', sourceRevision: number })}>{VERB.restore}</Button>
        <p className="access__job">{HISTORY.restoreJob(number)}</p>
      </>}
    </div>
  </article>;
}

/**
 * The saved changes as a timeline: a day, then one line a change in words,
 * newest first. `?kind=` and `?id=` keep the changes to one kind or one
 * entity; `?rev=` is the change whose detail stands beside the list, where
 * there is room, or in its place where there is not.
 */
export function HistoryTimeline({ editing }) {
  const { policy } = editing;
  const [params, setParams] = useSearchParams();
  // A kind the history cannot be kept to is no filter at all.
  const kind = [...FILTERED, 'permission'].includes(params.get('kind')) ? params.get('kind') : null;
  const id = params.get('id');
  const all = useMemo(() => [...(policy.history ?? [])].sort((a, b) => b.at - a.at || (numberOf(b) ?? 0) - (numberOf(a) ?? 0)), [policy.history]);
  // A server from before the history named what changed has nothing to filter by.
  const named = all.some(row => row.entities);
  // Groups are a choice once a change names one: a household without them has nothing to keep to.
  const kinds = FILTERED.filter(value => value !== 'group' || kind === 'group' || all.some(row => row.entities?.some(entry => entry.kind === 'group')));
  const rows = kind && (named || kind === 'permission') ? all.filter(row => touches(row, kind, id)) : all;
  const picked = rows.find(row => row.receipt === params.get('rev')) ?? null;
  const shown = picked ?? rows[0] ?? null;
  const set = changes => setParams(previous => {
    const next = new URLSearchParams(previous);
    for (const [key, value] of Object.entries(changes)) if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });
  const to = receipt => { const next = new URLSearchParams(params); next.set('rev', receipt); return `?${next}`; };
  const back = (() => { const next = new URLSearchParams(params); next.delete('rev'); const text = next.toString(); return text ? `?${text}` : HISTORY_PATH; })();
  const choices = useMemo(() => {
    const seen = new Map();
    for (const row of all) for (const entry of row.entities ?? []) if (entry.kind === kind && !seen.has(entry.id)) seen.set(entry.id, labelOf(entry));
    return [...seen].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [all, kind]);
  const days = [];
  for (const row of rows) { const day = dayOf(row.at); if (days.at(-1)?.day !== day) days.push({ day, rows: [] }); days.at(-1).rows.push(row); }
  if (!all.length) return <p className="access__none">{HISTORY.none}</p>;
  return <div className={`access-history${picked ? ' access-history--picked' : ''}`}>
    <div className="access-history__list">
      {(named || kind) && <div className="access-history__filter">
        {named && <SegmentedControl size="xs" aria-label={HISTORY.filterKind} value={FILTERED.includes(kind) ? kind : ''}
          data={[{ value: '', label: HISTORY.any }, ...kinds.map(value => ({ value, label: WORD_OF[value].many }))]}
          onChange={value => set({ kind: value, id: null, rev: null })} />}
        {FILTERED.includes(kind) && choices.length > 0 && <NativeSelect size="xs" aria-label={HISTORY.filterEntity} value={id ?? ''}
          data={[{ value: '', label: HISTORY.anyOf(WORD_OF[kind].one.toLowerCase()) }, ...choices]} onChange={event => set({ id: event.currentTarget.value, rev: null })} />}
        {kind === 'permission' && id && <span className="access-history__about"><span className="access__id">{id}</span>
          <UnstyledButton className="access-tree__control" onClick={() => set({ kind: null, id: null, rev: null })}>{HISTORY.any}</UnstyledButton></span>}
        <span className="access-history__count" role="status">{HISTORY.shown(rows.length, all.length)}</span>
      </div>}
      {!rows.length ? <p className="access__none">{HISTORY.nothingMatches}</p> : days.map(group => <section key={group.day} className="access-history__day" aria-label={dayWord(group.day)}>
        <h2>{dayWord(group.day)}</h2>
        <ol>{group.rows.map(row => {
          const current = row.kind === 'published' && numberOf(row) === policy.revision;
          return <li key={row.receipt}>
            <Link to={to(row.receipt)} replace aria-current={shown?.receipt === row.receipt ? 'true' : undefined}>
              <time dateTime={new Date(row.at).toISOString()}>{timeOf(row.at)}</time>
              <span className="access-history__label">{row.kind === 'membership' ? HISTORY.place : HISTORY.revision(numberOf(row))}</span>
              <span className="access-history__words">{sentenceOf(row)}{current && <em className="access__flag">{HISTORY.current}</em>}</span>
            </Link>
          </li>;
        })}</ol>
      </section>)}
    </div>
    <div className="access-history__beside">
      {picked && <p className="access-history__back"><Link to={back} replace>{HISTORY.back}</Link></p>}
      {shown && <ChangeDetail key={shown.receipt} row={shown} editing={editing} />}
    </div>
  </div>;
}

/** `/admin/access/history`: every saved change, newest first, and the way back to a revision. */
export default function PolicyHistory() {
  const editing = usePolicyEditing();
  const { policy } = editing;
  const change = policyChange(editing);
  return <div className="access access--history">
    <header className="access__head access-head">
      <div className="access-head__top">
        <h1 className="access__title">{HISTORY.title}</h1>
        <EditSlot done={change.done} busy={Boolean(change.dock)} />
      </div>
    </header>
    {editing.loading ? <LoadingState componentId="PolicyHistory" regionId="list"
      placeholder={PolicyHistoryListShape} label={COMMON.thing.history} />
      : !policy ? (editing.lock?.reason === 'refused'
        ? <AccessProblem error={{ status: 403 }} what={capital(COMMON.thing.history)} />
        : <EditingLock editing={editing} />)
        : <>
          <EditingLock editing={editing} />
          <div className="access__history"><HistoryTimeline editing={editing} /></div>
          <ReviewDock change={change.dock} />
        </>}
  </div>;
}

function PolicyHistoryListShape() {
  return <ListShape count={4} detail trailing />;
}
