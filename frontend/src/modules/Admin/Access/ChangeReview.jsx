import React, { useEffect, useRef } from 'react';
import { Button } from '@mantine/core';
import { EntityLink } from './EntityPage.jsx';
import { ACCESS_HOME } from './accessLinks.js';
import { useAccessShell } from './accessShell.js';
import { groupName } from './groups.js';
import { limitsNotApplied } from './RoleLimits.jsx';
import { limitWords, roleHolderIds, selectionWords } from './roleSelections.js';
import { COMMON, OVERVIEW, PLACE_EDIT, REVIEW, VERB } from './words.js';

const LIST_LIMIT = 12;
const sameList = (a = [], b = []) => a.length === b.length && a.every(item => b.includes(item));

/** Without a page's own names a group still has the name its id carries. */
const groupNames = (kind, id) => (kind === 'group' ? groupName(id) : null);
/**
 * A previewed change in plain words. `lines` say what is being changed;
 * `people` say whose access moves and how; `nobody` is true when the server
 * found nobody whose access changes. Everything comes from the preview's own
 * `diff` and `changes`; who holds a role whose content limits change comes
 * from `policy`, since the server lists permissions gained and lost only.
 * `nameFor(kind, id)` puts names in place of the ids of people and groups.
 */
export function summarize(preview, roles = [], policy = null, nameFor = groupNames) {
  const diff = preview?.diff ?? {};
  const nameOf = id => roles.find(role => role.id === id)?.name ?? id;
  const lines = [];
  let title = REVIEW.title;
  const called = (kind, id) => nameFor(kind, id) ?? id;
  // A group the policy does not have yet is being made: that is said before what it is given.
  const isNew = group => diff.kind === 'saveGroup' && Boolean(policy) && !(policy.groups ?? []).some(row => row.id === group.id);
  for (const group of (diff.groupChanges ?? []).filter(isNew)) {
    title = REVIEW.createGroupTitle;
    lines.push({ text: REVIEW.createGroup(called('group', group.id)), detail: group.added?.length ? REVIEW.inIt(group.added.map(id => called('person', id))) : REVIEW.nobodyInIt });
  }
  if (diff.kind === 'restore') {
    title = REVIEW.restoreTitle(diff.sourceRevision);
    lines.push({ text: REVIEW.restores(diff.sourceRevision) });
  }
  for (const { before, after } of diff.assignmentChanges ?? []) {
    const row = after ?? before;
    const who = row.subject.kind === 'group' ? REVIEW.group(called('group', row.subject.id)) : called('person', row.subject.id);
    lines.push({ text: after ? REVIEW.giveRole(nameOf(row.roleId), who) : REVIEW.takeRole(nameOf(row.roleId), who),
      ...(row.resource ? { detail: REVIEW.onlyOn(row.resource) } : {}) });
  }
  const shown = new Map();
  const edited = preview?.candidate?.role?.id ?? preview?.candidate?.roleId ?? null;
  for (const change of diff.roleChanges ?? []) {
    const name = change.after?.name ?? change.before?.name ?? change.roleId;
    const limited = JSON.stringify(change.before?.content ?? null) !== JSON.stringify(change.after?.content ?? null);
    // A built-in parent's defaults arrive as a source with no service; the parent line and the gains say it.
    const words = source => selectionWords(source).replace(/^E/, 'e');
    const dropped = source => words({ ...source, includeFuture: false }).replace(/, as it stood.*$/, '.');
    const selections = () => {
      // A pattern is said in the server's own words: what it covers today, and that it reaches what is declared later.
      if (Array.isArray(change.addedPatterns) || Array.isArray(change.removedPatterns)) {
        for (const row of change.addedPatterns ?? []) lines.push({ text: row.text, pattern: row.label });
        for (const row of change.removedPatterns ?? []) lines.push({ text: row.text, pattern: row.label });
        return;
      }
      for (const source of (change.addedFuture ?? []).filter(row => row.serviceId)) {
        const own = (source.path?.length ?? 1) === 1;
        lines.push({ text: own ? REVIEW.select(words(source)) : REVIEW.selectThrough(nameOf(source.path.at(-1)), words(source)),
          ids: source.actions ?? [], idsLabel: REVIEW.todayThatIs, detail: source.actions?.length ? null : REVIEW.noneFits });
      }
      for (const source of (change.removedFuture ?? []).filter(row => row.serviceId)) {
        lines.push({ text: (source.path?.length ?? 1) === 1 ? REVIEW.stopSelecting(dropped(source))
          : REVIEW.stopSelectingThrough(nameOf(source.path.at(-1)), dropped(source)) });
      }
    };
    // The server's `direct` is everything the role has in its own right, selections included.
    const named = () => {
      if (preview?.candidate?.role?.id === change.roleId && Array.isArray(preview.candidate.role.direct)) return preview.candidate.role.direct;
      const selected = new Set((change.after.future ?? []).filter(row => row.serviceId && (row.path?.length ?? 1) === 1)
        .flatMap(row => (change.addedFuture ?? []).find(added => added.path?.join() === row.path?.join() && added.serviceId === row.serviceId)?.actions ?? []));
      return change.after.direct.filter(id => !selected.has(id));
    };
    const limits = () => {
      if (!limited || !change.after) return;
      lines.push({ text: REVIEW.limitsFor(name, limitWords(change.after.content)), detail: REVIEW.limitsBefore(limitWords(change.before?.content)) });
      for (const id of roleHolderIds(change.roleId, policy)) shown.set(id, [...shown.get(id) ?? [], name]);
    };
    // A role that inherits from the edited one is listed by the server when its limits move with it.
    if (change.before && change.after && edited && change.roleId !== edited) {
      if (change.added?.length) lines.push({ text: REVIEW.heirGains(name), ids: change.added, inline: true });
      if (change.removed?.length) lines.push({ text: REVIEW.heirLoses(name), ids: change.removed, inline: true });
      limits();
      continue;
    }
    if (!change.before) {
      const names = named();
      lines.push({ text: REVIEW.createRole(name), ids: names, idsLabel: names.length ? REVIEW.itNames : null,
        detail: [names.length ? null : REVIEW.namesNone,
          change.after.parents?.length ? REVIEW.inheritsFrom(change.after.parents.map(nameOf)) : null].filter(Boolean).join(' ') || null });
      selections();
      limits();
    } else if (!change.after) {
      lines.push({ text: REVIEW.retireRole(name), detail: REVIEW.retireDetail });
    } else {
      lines.push({ text: REVIEW.changeRole(name),
        detail: [change.before.name !== change.after.name ? REVIEW.renamedFrom(change.before.name) : null,
          sameList(change.before.parents, change.after.parents) ? null
            : REVIEW.parents((change.after.parents ?? []).map(nameOf), (change.before.parents ?? []).map(nameOf)),
        ].filter(Boolean).join(' ') || null });
      selections();
      if (change.added?.length) lines.push({ text: REVIEW.itGains, ids: change.added, inline: true });
      if (change.removed?.length) lines.push({ text: REVIEW.itLoses, ids: change.removed, inline: true });
      limits();
    }
  }
  for (const group of (diff.groupChanges ?? []).filter(row => !isNew(row))) {
    const named = ids => ids.map(id => called('person', id));
    lines.push({ text: REVIEW.changeGroup(called('group', group.id)),
      detail: [group.added?.length ? REVIEW.adds(named(group.added)) : null, group.removed?.length ? REVIEW.removes(named(group.removed)) : null].filter(Boolean).join(' ') || null });
  }
  if (diff.personId) lines.push({ text: REVIEW.personal(diff.effect, diff.personId), ids: [diff.action] });
  const people = new Map();
  for (const change of preview?.changes ?? []) {
    const id = change.subject?.id;
    if (!people.has(id)) people.set(id, { id, kind: change.subject?.kind, gains: [], loses: [], cannotUse: false });
    const entry = people.get(id);
    const was = change.before?.effect === 'allow', will = change.after?.effect === 'allow';
    if (will && !was) entry.gains.push(change.action);
    if (was && !will) entry.loses.push(change.action);
    if (change.after?.access === 'unavailable') entry.cannotUse = true;
  }
  for (const [id, through] of shown) {
    if (!people.has(id)) people.set(id, { id, kind: 'person', gains: [], loses: [], cannotUse: false });
    people.get(id).shown = through;
  }
  const moved = [...people.values()].filter(entry => entry.gains.length || entry.loses.length || entry.shown);
  // Whoever is given the change and gains nothing is named, and called "already has it" only where the preview says so for all of it.
  const given = new Set([...(diff.groupChanges ?? []).flatMap(group => group.added ?? []),
    ...(diff.assignmentChanges ?? []).filter(row => row.after?.subject.kind === 'group').flatMap(row => policy?.groups?.find(group => group.id === row.after.subject.id)?.personIds ?? [])]);
  const same = [...given].map(id => ({ id, rows: (preview?.changes ?? []).filter(row => row.subject?.id === id) }))
    .filter(({ id, rows }) => rows.length && !moved.some(entry => entry.id === id))
    .map(({ id, rows }) => ({ name: called('person', id), held: rows.every(row => row.before?.effect === 'allow' && row.after?.effect === 'allow' && row.after.access !== 'unavailable') }));
  return { title, lines, people: moved, nobody: moved.length === 0, ...(same.length ? { same } : {}) };
}

function Ids({ ids }) {
  const shown = ids.slice(0, LIST_LIMIT);
  return <span className="access__run">
    {shown.map(id => <EntityLink key={id} kind="permission" id={id} />)}
    {ids.length > shown.length && <span className="access__row-note">{REVIEW.andMore(ids.length - shown.length)}</span>}
  </span>;
}

/** The apps a list of permissions is in, each with how many: what a change comes to, before the ids. */
export function byApp(ids) {
  const apps = new Map();
  for (const id of ids) { const app = id.split('.')[0]; apps.set(app, (apps.get(app) ?? 0) + 1); }
  return [...apps].map(([app, count]) => (count > 1 ? REVIEW.appCount(app, count) : app)).join(', ');
}
/** What somebody gains or loses: the apps first, the permission ids when asked for. */
function Move({ word, ids }) {
  return <details className="access-review__move">
    <summary><span className="access-review__verb">{word}</span> {REVIEW.inApps(ids.length, byApp(ids))}</summary>
    <Ids ids={ids} />
  </details>;
}

/**
 * The one review every edit in the Access view ends in, in the same place on
 * every page: pinned to the bottom of the pane. `change` is what an adapter
 * below made of an editor's state:
 *
 *   asking   the server is being asked what the change would do
 *   pending  changes made on the page and not yet reviewed: "2 changes", Review, Cancel
 *   review   what changes, who it changes for, when; then the commit and Cancel
 *   failed   why nothing was changed
 *
 * The commit is Publish. Handing the ownership over is the one change that
 * cannot be taken back by the person who made it: its commit is red and reads
 * "Hand over", and it is asked twice.
 */
export function ReviewDock({ change: given }) {
  const { lock } = useAccessShell();
  // While Access is locked nothing is sent from here, whatever the page says of its own change.
  const change = given && lock ? { ...given, blocked: lockWord(lock) } : given;
  const dock = useRef(null);
  const state = change?.state ?? null;
  // The review is where the next key press belongs: it comes into view and takes the focus, so Tab goes to Publish and a screen reader starts reading it.
  useEffect(() => {
    if (state !== 'review' && state !== 'failed') return;
    dock.current?.scrollIntoView?.({ block: 'nearest' });
    dock.current?.focus?.({ preventScroll: true });
  }, [state, change?.step]);
  if (!change) return null;
  if (state === 'failed') return <div ref={dock} tabIndex={-1} className="access-dock access-dock--problem" role="alert">
    <p>{change.text}</p>
    <div className="access__actions"><Button size="xs" variant="default" onClick={change.onDismiss}>{COMMON.close}</Button>{change.extra}</div>
  </div>;
  if (state === 'asking') return <p ref={dock} className="access-dock access-dock--busy" role="status">{REVIEW.asking}</p>;
  if (state === 'pending') return <div ref={dock} className="access-dock access-dock--bar" role="group" aria-label={REVIEW.notPublished}>
    <span className="access-dock__count">{change.count != null ? REVIEW.changes(change.count) : change.label}</span>
    {change.blocked && <span className="access-dock__blocked">{change.blocked}</span>}
    <Button size="xs" disabled={Boolean(change.blocked)} onClick={change.onReview}>{VERB.review}</Button>
    <Button size="xs" variant="subtle" onClick={change.onCancel}>{VERB.cancel}</Button>
  </div>;
  return <section ref={dock} tabIndex={-1} className={`access-dock access-dock--review${change.danger ? ' access-dock--danger' : ''}`} aria-label={REVIEW.label}>
    <h3>{change.title}</h3>
    <div className="access-review">
      <div className="access-review__part">
        <h4>{REVIEW.what}</h4>
        <ul className="access__review-lines">{change.what.map((line, index) => <li key={index}>
          <span>{line.text}{line.inline && line.ids ? ' ' : ''}{line.inline && line.ids && <Ids ids={line.ids} />}</span>
          {!line.inline && line.ids?.length > 0 && <span className="access__review-detail">{line.idsLabel ? `${line.idsLabel} ` : ''}<Ids ids={line.ids} /></span>}
          {line.detail && <span className="access__review-detail">{line.detail}</span>}
        </li>)}</ul>
      </div>
      <div className="access-review__part">
        <h4>{REVIEW.who}</h4>
        {change.who}
      </div>
      <div className="access-review__part">
        <h4>{REVIEW.when}</h4>
        {change.when}
      </div>
    </div>
    <div className="access__actions">
      <Button size="sm" color={change.danger ? 'red' : undefined} loading={change.busy} disabled={Boolean(lock)} onClick={change.onCommit}>{change.commit ?? VERB.publish}</Button>
      <Button size="sm" variant="subtle" disabled={change.busy} onClick={change.onCancel}>{VERB.cancel}</Button>
    </div>
  </section>;
}

/**
 * A change to the access policy, as the dock shows it, and what the last
 * publish did. `extra` adds lines the server's preview does not carry.
 */
export function policyChange(editing, { roles = editing?.policy?.roles ?? [], nameFor } = {}) {
  if (!editing) return { dock: null, done: null };
  const { preview, busy, failure, published, policy } = editing;
  const done = published && !preview ? {
    text: REVIEW.publishedAs(published.revision),
    // Undoing is a restore of the revision the change was made on, reviewed and published like any other.
    onUndo: published.from != null && !editing.lock ? () => editing.review({ kind: 'restore', sourceRevision: published.from }) : null,
  } : null;
  if (failure) return { done, dock: { state: 'failed', text: failure.text, onDismiss: editing.dismiss } };
  if (!preview) return { done, dock: busy ? { state: 'asking' } : null };
  const summary = summarize(preview, roles, policy, nameFor);
  const limited = summary.lines.some(line => line.text.startsWith(REVIEW.limitsLead));
  const notApplied = limited ? limitsNotApplied(policy?.mode) : null;
  const unchanged = [true, false].map(held => (summary.same ?? []).filter(row => row.held === held).map(row => row.name));
  const who = <>{summary.nobody ? <p>{limited ? REVIEW.nobodyLimits : REVIEW.nobody}</p>
      : <ul className="access__review-people">{summary.people.map(person => <li key={person.id}>
        <EntityLink kind="person" id={person.id} />
        <span>
          {person.gains.length > 0 && <Move word={REVIEW.gains} ids={person.gains} />}
          {person.loses.length > 0 && <Move word={REVIEW.loses} ids={person.loses} />}
          {person.shown && <span className="access__review-move">{REVIEW.shownChanges(person.shown)}</span>}
          {person.cannotUse && <span className="access__review-detail">{REVIEW.cannotUse}</span>}
        </span>
      </li>)}</ul>}
    {unchanged.map((names, index) => names.length > 0 && <p key={index} className="access__review-detail">{REVIEW.noChange(names, index === 0)}</p>)}</>;
  const when = <><p>{REVIEW.savedAfter(preview.revision)} {REVIEW.after[policy?.mode] ?? ''}</p>
    {notApplied && <p className="access__review-detail">{notApplied}</p>}</>;
  return { done, dock: {
    state: 'review', title: summary.title, what: summary.lines, busy, who, when,
    onCommit: editing.publish, onCancel: editing.cancel,
  } };
}

/** Why a page has no Edit, in two or three words, for the spot where Edit would be. */
export const lockWord = lock => (lock ? REVIEW.lockWord[lock.reason] ?? REVIEW.lockWord.other : null);

/**
 * The lock of the whole of Access, over whatever page is open: why nothing can be changed, and Retry. After a handover it asks
 * for a new sign-in; `alone` when it stands in place of a page that shows what was read before.
 */
export function AccessLock({ lock, onRetry, alone = false }) {
  if (!lock?.text) return null;
  const { handover, own, at } = lock;
  return <div className="access">
    {alone && <h1 className="access__title">{OVERVIEW.title}</h1>}
    <p className="access__lock" role="status">
      {handover && <>{PLACE_EDIT.wasHandedOver} <a href={ACCESS_HOME}>{PLACE_EDIT.signInAgain}</a> {PLACE_EDIT.toSeePlaces} </>}
      {(!handover || (at && !own && !alone)) && <>{lock.text} <Button size="compact-xs" variant="default" loading={lock.checking} onClick={onRetry}>{COMMON.retry}</Button></>}
    </p>
  </div>;
}

/** The one line that says why the editors on a page are switched off. */
export function EditingLock({ editing }) {
  // The lock of the whole of Access is said once, by the frame.
  if (!editing?.lock || editing.lock.kept) return null;
  return <p className="access__lock">
    {editing.lock.text}
    {editing.lock.retry && <> <Button size="compact-xs" variant="default" onClick={editing.reload}>{COMMON.retry}</Button></>}
  </p>;
}
