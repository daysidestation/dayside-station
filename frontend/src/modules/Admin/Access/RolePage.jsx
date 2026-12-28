import React, { useContext, useEffect, useRef, useState } from 'react';
import { Button } from '@mantine/core';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import EntityPage, { EditSlot, EntityLink, LinkRun, PagedRows, Section } from './EntityPage.jsx';
import { EditingLock, ReviewDock, lockWord } from './ChangeReview.jsx';
import { GivesEditing, LockedRoleDraft, MadeOfFields, draftChange, givePath, useRoleDraft, useRolePick } from './RoleEditing.jsx';
import { limitsNotApplied } from './RoleLimits.jsx';
import { limitLines } from './roleSelections.js';
import { parsePattern, pathOf, patternLabel, selectorPatterns, tickPath } from './rolePatterns.js';
import GivenTree, { addPath, inheritedPath, inheritedPatterns, patternFuture, RoleOutline, Sources } from './GivenTree.jsx';
import RefusalsFor from './Refusals.jsx';
import { EntityChanges } from './PolicyHistory.jsx';
import { useNameOf, useRoleGuard, useTyped } from './accessShell.js';
import { ACTIONS, COMMON, HEADING, INDEX, PERSON, PLACE, ROLE_EDIT, ROLE_PAGE, WHO, WORD, capital } from './words.js';
import { useAccessEntity } from './useAccessModel.js';
import { usePolicyEditing } from './usePolicyEditing.js';
import { linkTo } from './accessLinks.js';

const THROUGH = { membership: WORD.comesWithPlace, assignment: PERSON.through.assignment };
const WITHHELD = ROLE_PAGE.withheld;
const allOf = data => [...new Set([...data.direct, ...data.selected, ...data.inherited.map(row => row.id)])];

/** What the role holds: the server's list when it gives one, or the stored selections read as patterns. */
export function holdsOf(data, stored = null) {
  if (data.patterns) return data.patterns;
  return selectorPatterns(stored?.definition?.selectors).map(entry => ({ ...parsePattern(entry), label: patternLabel(entry), from: data.id, inherited: false }));
}

export function roleHead(data, nameOf = () => null, map = false) {
  const people = data.holders.length;
  const states = [data.builtIn ? INDEX.builtIn : INDEX.custom, people ? ROLE_PAGE.people(people) : ROLE_PAGE.nobodyHas];
  if (map) return { states: data.builtIn ? states.slice(1) : states };
  const total = data.covers?.total ?? allOf(data).length;
  return {
    states,
    summary: !total ? ROLE_PAGE.givesNothing : [ROLE_PAGE.summary(total, people),
      data.inherited?.length && data.parents?.length ? ROLE_PAGE.sources(total - data.inherited.length, data.inherited.length, data.parents.map(parent => nameOf('role', parent) ?? PLACE[parent] ?? parent)) : null].filter(Boolean).join(' '),
  };
}

/** "Made of": what the role is built from. Its parents, its limits and the groups it is given to. */
function MadeOf({ data, stored, editing, state, edit }) {
  const policy = editing?.policy;
  const outline = useContext(RoleOutline);
  const groups = (policy?.assignments ?? []).filter(row => row.roleId === data.id && row.subject?.kind === 'group');
  const lines = stored ? limitLines(stored.content, stored.definition?.content) : [];
  const note = lines.length ? limitsNotApplied(policy?.mode) : null;
  const blocked = Boolean(editing?.lock) || Boolean(editing?.held);
  return <Section title={HEADING.madeOf}>
    {!data.builtIn && editing && <EditingLock editing={editing} />}
    {edit && state.draft && <MadeOfFields draft={state.draft} onChange={state.setDraft} policy={policy} disabled={blocked} />}
    <ul className="access-through">
      {data.builtIn && <li className="access-through__row">
        <span className="access-through__label">{INDEX.column.kind}</span>
        <span className="access-through__value">{ROLE_PAGE.builtInJob}</span>
      </li>}
      {!(edit && state.draft) && <>
        <li className="access-through__row">
          <span className="access-through__label">{ROLE_EDIT.parents}</span>
          <span className="access-through__value">{outline && data.parents.length
            ? <span className="access__run">{data.parents.map(id => <Link key={id} to={linkTo({ kind: 'role', id })}>{outline.nameOf('role', id) || id}</Link>)}</span>
            : <LinkRun kind="role" ids={data.parents} none={COMMON.none} />}</span>
          <span className="access-through__state">{data.parents.length ? ROLE_PAGE.alsoGives : null}</span>
        </li>
        {!data.builtIn && (lines.length ? lines.map(line => <li key={line.key} className="access-through__row">
          <span className="access-through__label">{ROLE_PAGE.limit}</span>
          <span className="access-through__value">{line.text}</span>
          <span className="access-through__state">{line.from}</span>
        </li>) : <li className="access-through__row">
          <span className="access-through__label">{ROLE_EDIT.limits}</span>
          <span className="access-through__value access__none">{ROLE_EDIT.noLimits}</span>
        </li>)}
      </>}
      {groups.map(row => {
        const members = (policy.groups ?? []).find(group => group.id === row.subject.id)?.personIds ?? [];
        return <li key={row.id} className="access-through__row">
          <span className="access-through__label">{ROLE_PAGE.group}</span>
          <span className="access-through__value"><EntityLink kind="group" id={row.subject.id} />
            {row.resource && <span className="access__row-note">{PERSON.onlyOn(row.resource)}</span>}
            {members.length ? <LinkRun kind="person" ids={members} /> : <span className="access__none">{ROLE_PAGE.emptyGroup}</span>}</span>
          {edit && <span className="access-through__edit"><Button size="compact-xs" variant="subtle" disabled={blocked} aria-label={ROLE_PAGE.takeFromGroup(row.subject.id)}
            onClick={() => editing.review({ kind: 'revoke', assignmentId: row.id })}>{COMMON.remove}</Button></span>}
        </li>;
      })}
    </ul>
    {note && <p className="access__row-note">{note}</p>}
    {edit && state.draft && <p className="access__retire">
      <Button size="compact-xs" variant="subtle" color="red" disabled={blocked || Boolean(state.stuck)} onClick={state.retire}>{ROLE_PAGE.retire}</Button>
      {state.stuck?.people && <span className="access__row-note">{ROLE_EDIT.retireGiven.before} <span className="access__run">{state.stuck.people.map(person => <EntityLink key={person} kind="person" id={person} mono={false} />)}</span>. {ROLE_EDIT.retireGiven.after(state.stuck.people.length)}</span>}
      {state.stuck && !state.stuck.people && <span className="access__row-note">{state.stuck}</span>}
    </p>}
  </Section>;
}

// The standalone role page only has the older detail response.
function standalonePattern(id, holds) {
  const blankets = holds.filter(entry => !entry.inherited && String(entry.pattern).endsWith('*'));
  if (blankets.length === 1) return blankets[0].label;
  const path = pathOf({ id, serviceId: id.split('.')[0] }).split('.');
  return blankets.filter(entry => entry.pattern !== '*').map(entry => [entry, parsePattern(entry).prefix ?? []])
    .filter(([, prefix]) => prefix.every((part, index) => path[index] === part)).sort((a, b) => b[1].length - a[1].length)[0]?.[0].label;
}

/** "Gives": what the role holds, then what that covers today as the one tree. */
function Gives({ data, stored }) {
  const outline = useContext(RoleOutline);
  const nameOf = useNameOf();
  const future = outline ? inheritedPatterns(outline.policy, [data.id]) : [];
  const holds = [...holdsOf(data, stored).filter(entry => !entry.inherited
    || !future.some(pattern => pattern.from === entry.from && pattern.label === entry.label)), ...future];
  const detailed = allOf(data);
  const declared = outline?.data.byPermission;
  const ids = outline?.actions ? [...outline.actions, ...detailed.filter(id => !declared.has(id))] : detailed;
  const extra = outline?.actions ? detailed.filter(id => declared.has(id) && !outline.actions.has(id)) : [];
  const paths = new Map();
  const patterns = new Map();
  if (outline) {
    const summary = outline.policy.roles?.find(role => role.id === data.id);
    if (Array.isArray(summary?.covered)) {
      for (const entry of summary.covered) {
        if (entry?.path?.length !== 1 || entry.path[0] !== data.id || typeof entry.pattern !== 'string') continue;
        const labels = patterns.get(entry.action) ?? new Set();
        labels.add(entry.pattern);
        patterns.set(entry.action, labels);
      }
    }
    const inherited = Array.isArray(summary?.inherited) ? summary.inherited : [];
    for (const entry of inherited) {
      const path = inheritedPath(summary, entry);
      if (path) addPath(paths, entry.action, path);
    }
    // Older detail answers identify the source but omit the intermediate roles.
    for (const { id, from } of data.inherited) {
      if (from && !paths.get(id)?.some(source => source.path.at(-1) === from)) addPath(paths, id, [from]);
    }
  }
  const from = new Map(data.inherited.map(row => [row.id, row.from]));
  const direct = new Set(data.direct);
  const own = id => {
    if (direct.has(id)) return outline ? { word: ACTIONS.direct, node: ACTIONS.direct } : { word: ROLE_EDIT.named, node: ROLE_PAGE.namedHere };
    if (data.selected.includes(id)) {
      const by = outline ? [...(patterns.get(id) ?? [])].join(', ') : standalonePattern(id, holds);
      const word = by || (data.builtIn ? ROLE_PAGE.defaults : ROLE_PAGE.aPattern);
      return { word, node: by ? <>{COMMON.through} <span className="access__id">{by}</span></> : data.builtIn ? ROLE_PAGE.aDefault : ROLE_PAGE.throughPattern };
    }
    return null;
  };
  const through = id => {
    const ways = paths.get(id);
    const source = own(id);
    if (ways) return { node: <Sources own={source?.node} paths={ways} /> };
    if (source) return source;
    const parent = from.get(id);
    return parent ? { word: nameOf('role', parent) ?? parent, node: <>{ROLE_PAGE.from} <EntityLink kind="role" id={parent} /></> } : null;
  };
  const kept = Object.entries(data.covers?.withheld ?? {}).filter(([, count]) => count > 0);
  const title = outline ? ACTIONS.gives(outline.counts.get(data.id), outline.data.byPermission.size) : HEADING.gives;
  return <Section title={title} job={outline && (ids.length || extra.length) ? ACTIONS.roleRequirements : null}>
    {(!outline || holds.length > 0 || data.direct.length > 0) && <div role="group" aria-label={ROLE_EDIT.holds}>
      <h3>{ROLE_EDIT.holds}</h3>
      {!holds.length && !data.direct.length && <p className="access__none">{data.builtIn ? ROLE_PAGE.noPattern : ROLE_PAGE.nothingOwn}</p>}
      <ul className="access-through access-through--holds">
        {holds.map(entry => <li key={`${entry.from}:${entry.label}`} className="access-through__row">
          <span className="access-through__value"><span className="access__id">{entry.label}</span></span>
          <span className="access-through__state">{entry.pattern === '*' ? ROLE_PAGE.everything
            : String(entry.pattern).endsWith('*') ? patternFuture(entry, outline) : ROLE_EDIT.onePermission}</span>
          {entry.inherited && <span className="access-through__edit">{entry.paths ? <Sources paths={entry.paths} />
            : <>{ROLE_PAGE.from} <EntityLink kind="role" id={entry.from} /></>}</span>}
        </li>)}
        {data.direct.length > 0 && <li className="access-through__row">
          <span className="access-through__value">{outline ? ACTIONS.byName : ROLE_EDIT.byName(data.direct.length)}</span>
          <span className="access-through__state">{ROLE_EDIT.nothingLater}</span>
        </li>}
      </ul>
    </div>}
    <div role="group" aria-label={outline ? title : ROLE_EDIT.coversToday}>
      {!outline && <h3>{ROLE_EDIT.coversToday}<span className="access__count">{ids.length}</span></h3>}
      {(!outline || ids.length > 0) && <GivenTree name={`role.${data.id}`} ids={ids} through={through} none={COMMON.nothing} />}
      {extra.length > 0 && <p className="access__row-note">{ACTIONS.otherGrants}{' '}
        <span className="access__run">{extra.map(id => <Link key={id} to={outline.permissionLink(id)}>{id}</Link>)}</span></p>}
      {kept.length > 0 && <p className="access__row-note">{ROLE_PAGE.kept(kept.map(([reason, count]) => `${count.toLocaleString()} ${WITHHELD[reason] ?? reason}`).join(', '))}</p>}
    </div>
    {data.denied?.length > 0 && <div role="group" aria-label={ROLE_PAGE.denied}>
      <h3>{ROLE_PAGE.denied}<span className="access__count">{data.denied.length}</span></h3>
      <p className="access__job">{ROLE_PAGE.deniedJob}</p>
      <LinkRun kind="permission" ids={data.denied} />
    </div>}
  </Section>;
}

export function RoleView({ data, model = null, editing = null, state = null, edit = false, picker }) {
  // Limits and older selections are part of the stored role, which the policy read carries. Built-in roles have neither.
  const stored = data.builtIn ? null : editing?.policy?.roles?.find(row => row.id === data.id) ?? null;
  const editingNow = edit && Boolean(state?.draft);
  return <>
    {state?.dropped > 0 && <p className="access__lock" role="alert">{ROLE_EDIT.dropped(state.dropped)}</p>}
    {editingNow && state.kept && <p className="access__edit-note" role="status">{ROLE_EDIT.kept}</p>}
    <MadeOf data={data} stored={stored} editing={editing} state={state} edit={edit} />
    {/* Reading, who has the role stands beside what it gives, so both answer in one screen. Editing, the picker has the width. */}
    <div className={editingNow ? undefined : 'access__beside'}>
      {editingNow ? <GivesEditing picker={picker} draft={state.draft} onChange={state.setDraft} policy={editing.policy} disabled={Boolean(editing.lock) || editing.held} />
        : <Gives data={data} stored={stored} />}
      <Section title={HEADING.whoHas} count={data.holders.length}>
        <PagedRows rows={data.holders} label={WHO.listed.people} none={ROLE_PAGE.nobody} textOf={row => row.id}
          renderRow={row => <li key={row.id}>
            <span className="access__row-main"><EntityLink kind="person" id={row.id} /></span>
            <span className="access__row-why">{THROUGH[row.through] ?? row.through}</span>
          </li>} />
      </Section>
    </div>
    <RefusalsFor key={data.id} kind="role" id={data.id} model={model} published={editing?.published?.revision ?? null} />
    {/* A built-in role has the part too: the server is asked, and one line says there is nothing. */}
    <EntityChanges kind="role" id={data.id} history={editing?.policy?.history} />
  </>;
}

export default function RolePage() {
  const { id } = useParams();
  const resource = useAccessEntity('role', id);
  const editing = usePolicyEditing();
  return <RoleEditor id={id} editing={editing} resource={resource} />;
}

export function RoleEditor({ id, editing, resource, ready = true, onDuplicate, renderRows, giveRequest }) {
  const state = useRoleDraft(editing, id);
  const dirty = state.count > 0;
  useTyped(dirty);
  useRoleGuard(dirty);
  const [edit, setEdit] = useState(false);
  // A publish ends the edit, unless changes not yet reviewed are still in the draft: those stay on screen, in Edit.
  const shownId = useRef(id);
  useEffect(() => {
    if (!editing.policy) return;
    const same = shownId.current === id;
    shownId.current = id;
    if (!same || !(state.draft && state.count > 0)) setEdit(false);
  }, [id, editing.policy?.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  // A draft dropped because the role was saved elsewhere ends the edit: the page shows the role as it now is.
  useEffect(() => { if (state.dropped > 0) setEdit(false); }, [state.dropped]);
  // Sent here from a branch of the permissions (`?give=<path>`): Edit opens with that pattern ticked, for review like any other change.
  const [params, setParams] = useSearchParams();
  const give = givePath(giveRequest ?? params.get('give'));
  const canGive = Boolean(ready && give && state.can && resource.data && !resource.data.builtIn);
  useEffect(() => {
    if (!canGive) return;
    setEdit(true);
    state.setDraft(tickPath(state.stored, give, true));
    setParams(previous => { const next = new URLSearchParams(previous); next.delete('give'); next.delete('edit'); return next; }, { replace: true });
  }, [canGive, give]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sent here to change the role (`?edit=1`, from the list's Edit): Edit opens as soon as the role may be edited.
  const wanted = params.get('edit') === '1';
  const asked = ready && !give && wanted && Boolean(state.can && resource.data && !resource.data.builtIn);
  // A role that cannot be edited (it is locked, or it comes with a place) drops the request, so Edit never opens later unasked.
  const refused = ready && wanted && Boolean(resource.data && (resource.data.builtIn || editing.lock || (editing.policy && !state.can)));
  useEffect(() => {
    if (!asked && !refused) return;
    if (asked && !state.draft) { setEdit(true); state.start(); }
    setParams(previous => { const next = new URLSearchParams(previous); next.delete('edit'); return next; }, { replace: true });
  }, [asked, refused]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = useNameOf();
  const change = draftChange(state, editing);
  const groups = (editing.policy?.assignments ?? []).some(row => row.roleId === id && row.subject?.kind === 'group');
  const picker = useRolePick({ draft: ready && edit ? state.draft : null, onChange: state.setDraft, policy: editing.policy, disabled: Boolean(editing.lock) || editing.held });
  if (!ready) return <>
    {dirty && editing.lock && <LockedRoleDraft editing={editing} name={state.draft.name !== state.stored?.name ? state.draft.name : null} />}
    {renderRows?.(null)}
  </>;
  return <><EntityPage kind="role" id={id} resource={resource}
    dock={<ReviewDock change={change.dock} />}
    head={data => ({ ...roleHead(data, nameOf, Boolean(renderRows)),
      edit: <>{onDuplicate && !edit && state.can && !data.builtIn && <Button size="xs" variant="default" disabled={editing.held} onClick={() => onDuplicate(state.stored)}>{ROLE_EDIT.duplicate}</Button>}
        <EditSlot can={data.builtIn ? groups && Boolean(editing.policy && !editing.lock) : state.can} on={edit} done={change.done} busy={Boolean(change.dock)}
        onEdit={() => { setEdit(true); if (!data.builtIn) state.start(); }} onCancel={() => { setEdit(false); state.leave(); }}
        reason={data.builtIn ? capital(INDEX.builtIn) : lockWord(editing.lock) ?? (!state.stored && editing.policy ? ROLE_PAGE.notInPolicy : null)} /></> })}>
    {(data, model) => <RoleView data={data} model={model} editing={editing} state={state} edit={edit} picker={picker} />}
  </EntityPage>
    {renderRows?.(picker.pick)}
  </>;
}
