import React, { useEffect, useRef } from 'react';
import { Button } from '@mantine/core';
import { EntityLink } from './EntityPage.jsx';
import { limitsNotApplied } from './RoleLimits.jsx';
import { limitWords, roleHolderIds, selectionWords } from './roleSelections.js';

const LIST_LIMIT = 12;
const quoted = name => `\u201c${name}\u201d`;
const sameList = (a = [], b = []) => a.length === b.length && a.every(item => b.includes(item));

/**
 * A previewed change in plain words. `lines` say what is being changed;
 * `people` say whose access moves and how; `nobody` is true when the server
 * found nobody whose access changes. Everything comes from the preview's own
 * `diff` and `changes`; who holds a role whose content limits change comes
 * from `policy`, since the server lists permissions gained and lost only.
 */
export function summarize(preview, roles = [], policy = null) {
  const diff = preview?.diff ?? {};
  const nameOf = id => roles.find(role => role.id === id)?.name ?? id;
  const lines = [];
  let title = 'Review this change';
  if (diff.kind === 'restore') {
    title = `Go back to revision ${diff.sourceRevision}`;
    lines.push({ text: `Roles, assignments and personal settings return to what revision ${diff.sourceRevision} held. It is saved as a new revision, so this can be undone too.` });
  }
  for (const { before, after } of diff.assignmentChanges ?? []) {
    const row = after ?? before;
    const who = row.subject.kind === 'group' ? `the group ${row.subject.id}` : row.subject.id;
    lines.push({ text: after ? `Give the role ${quoted(nameOf(row.roleId))} to ${who}.` : `Take the role ${quoted(nameOf(row.roleId))} away from ${who}.`,
      ...(row.resource ? { detail: `Only on ${row.resource.type} ${row.resource.id}.` } : {}) });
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
      for (const source of (change.addedFuture ?? []).filter(row => row.serviceId)) {
        const own = (source.path?.length ?? 1) === 1;
        lines.push({ text: own ? `Select ${words(source)}` : `Through ${quoted(nameOf(source.path.at(-1)))}, it selects ${words(source)}`,
          ids: source.actions ?? [], idsLabel: 'Today that is', detail: source.actions?.length ? null : 'No permission fits today.' });
      }
      for (const source of (change.removedFuture ?? []).filter(row => row.serviceId)) {
        lines.push({ text: (source.path?.length ?? 1) === 1 ? `Stop selecting ${dropped(source)}`
          : `It no longer selects, through ${quoted(nameOf(source.path.at(-1)))}, ${dropped(source)}` });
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
      lines.push({ text: `Content limits for ${quoted(name)}: ${limitWords(change.after.content)}`, detail: `Before: ${limitWords(change.before?.content)}` });
      for (const id of roleHolderIds(change.roleId, policy)) shown.set(id, [...shown.get(id) ?? [], name]);
    };
    // A role that inherits from the edited one is listed by the server when its limits move with it.
    if (change.before && change.after && edited && change.roleId !== edited) {
      if (change.added?.length) lines.push({ text: `${quoted(name)}, which inherits from it, gains`, ids: change.added, inline: true });
      if (change.removed?.length) lines.push({ text: `${quoted(name)}, which inherits from it, loses`, ids: change.removed, inline: true });
      limits();
      continue;
    }
    if (!change.before) {
      const names = named();
      lines.push({ text: `Create the role ${quoted(name)}.`, ids: names, idsLabel: names.length ? 'It names' : null,
        detail: [names.length ? null : 'It names no permission by id.',
          change.after.parents?.length ? `It inherits from ${change.after.parents.map(nameOf).join(', ')}.` : null].filter(Boolean).join(' ') || null });
      selections();
      limits();
    } else if (!change.after) {
      lines.push({ text: `Retire the role ${quoted(name)}.`, detail: 'Nobody holds it and no role inherits from it.' });
    } else {
      lines.push({ text: `Change the role ${quoted(name)}.`,
        detail: [change.before.name !== change.after.name ? `Renamed from ${quoted(change.before.name)}.` : null,
          sameList(change.before.parents, change.after.parents) ? null
            : `Parent roles: ${change.after.parents?.length ? change.after.parents.map(nameOf).join(', ') : 'none'} (was ${change.before.parents?.length ? change.before.parents.map(nameOf).join(', ') : 'none'}).`,
        ].filter(Boolean).join(' ') || null });
      selections();
      if (change.added?.length) lines.push({ text: 'It gains', ids: change.added, inline: true });
      if (change.removed?.length) lines.push({ text: 'It loses', ids: change.removed, inline: true });
      limits();
    }
  }
  for (const group of diff.groupChanges ?? []) {
    lines.push({ text: `Change the group ${group.id}.`,
      detail: [group.added?.length ? `Adds ${group.added.join(', ')}.` : null, group.removed?.length ? `Removes ${group.removed.join(', ')}.` : null].filter(Boolean).join(' ') || null });
  }
  if (diff.personId) {
    lines.push(diff.effect === 'allow' ? { text: `Allow ${diff.personId} this permission personally, whatever their roles give.`, ids: [diff.action] }
      : diff.effect === 'deny' ? { text: `Deny ${diff.personId} this permission personally, whatever their roles give.`, ids: [diff.action] }
        : { text: `Remove the personal setting ${diff.personId} has on this permission. Their roles decide it again.`, ids: [diff.action] });
  }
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
  return { title, lines, people: moved, nobody: moved.length === 0 };
}

function Ids({ ids }) {
  const shown = ids.slice(0, LIST_LIMIT);
  return <span className="access__run">
    {shown.map(id => <EntityLink key={id} kind="permission" id={id} />)}
    {ids.length > shown.length && <span className="access__row-note">and {(ids.length - shown.length).toLocaleString()} more</span>}
  </span>;
}

const AFTER = {
  warn: 'Warnings judge by the new revision within a few seconds. Nothing is blocked.',
  enforce: 'The access rules use the new revision at once.',
};

/**
 * What the change on screen would do, with Publish and Cancel; or what became
 * of the last one. Renders nothing while there is nothing to say.
 */
export default function ChangeReview({ editing, roles = [] }) {
  const { preview, busy, failure, published } = editing;
  const panel = useRef(null);
  useEffect(() => { if (preview || failure || published) panel.current?.scrollIntoView?.({ block: 'nearest' }); }, [preview, failure, published]);
  if (failure) return <div ref={panel} className="access__review access__review--problem" role="alert">
    <p>{failure.text}</p>
    <div className="access__actions"><Button size="xs" variant="default" onClick={editing.dismiss}>Close</Button></div>
  </div>;
  if (published && !preview) return <div ref={panel} className="access__review access__review--done" role="status">
    <p>Published. The policy is now revision {published.revision}. {AFTER[editing.policy?.mode] ?? ''}</p>
    <p className="access__row-note">The lists on this page follow within a few seconds.</p>
  </div>;
  if (!preview) return busy ? <p className="access__review access__review--busy" role="status">Asking the server what this would change…</p> : null;
  const summary = summarize(preview, roles, editing.policy);
  const limited = summary.lines.some(line => line.text.startsWith('Content limits for'));
  const notApplied = limited ? limitsNotApplied(editing.policy?.mode) : null;
  return <section ref={panel} className="access__review" aria-label="Review the change">
    <h3>{summary.title}</h3>
    <ul className="access__review-lines">{summary.lines.map((line, index) => <li key={index}>
      <span>{line.text}{line.inline && line.ids ? ' ' : ''}{line.inline && line.ids && <Ids ids={line.ids} />}</span>
      {!line.inline && line.ids?.length > 0 && <span className="access__review-detail">{line.idsLabel ? `${line.idsLabel} ` : ''}<Ids ids={line.ids} /></span>}
      {line.detail && <span className="access__review-detail">{line.detail}</span>}
    </li>)}</ul>
    <h4>What changes for people</h4>
    {summary.nobody ? <p>{limited ? 'No permission moves, and nobody holds a role whose limits change.' : 'Nobody’s access changes with this.'}</p> : <ul className="access__review-people">
      {summary.people.map(person => <li key={person.id}>
        <EntityLink kind="person" id={person.id} />
        <span>
          {person.gains.length > 0 && <span className="access__review-move">gains <Ids ids={person.gains} /></span>}
          {person.loses.length > 0 && <span className="access__review-move">loses <Ids ids={person.loses} /></span>}
          {person.shown && <span className="access__review-move">what they are shown changes, through the role {person.shown.join(', ')}</span>}
          {person.cannotUse && <span className="access__review-detail">This person cannot sign in as an adult, so they cannot use it for now.</span>}
        </span>
      </li>)}
    </ul>}
    {notApplied && <p className="access__review-after">{notApplied}</p>}
    <p className="access__review-after">Publishing saves this as a new revision after revision {preview.revision}. {AFTER[editing.policy?.mode] ?? ''}</p>
    <div className="access__actions">
      <Button size="sm" loading={busy} onClick={editing.publish}>Publish</Button>
      <Button size="sm" variant="subtle" disabled={busy} onClick={editing.cancel}>Cancel</Button>
    </div>
  </section>;
}

/** The one line that says why the editors on a page are switched off. */
export function EditingLock({ editing }) {
  if (!editing?.lock) return null;
  return <p className="access__lock">
    {editing.lock.text}
    {editing.lock.retry && <> <Button size="compact-xs" variant="default" onClick={editing.reload}>Retry</Button></>}
  </p>;
}
