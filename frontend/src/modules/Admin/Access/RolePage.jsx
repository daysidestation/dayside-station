import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@mantine/core';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import EntityPage, { EditSlot, EntityLink, LinkRun, PagedRows, Section } from './EntityPage.jsx';
import { EditingLock, ReviewDock, lockWord } from './ChangeReview.jsx';
import { GivesEditing, MadeOfFields, draftChange, useRoleDraft } from './RoleEditing.jsx';
import { limitsNotApplied } from './RoleLimits.jsx';
import { limitLines } from './roleSelections.js';
import { parsePattern, pathOf, patternLabel, selectorPatterns, tickPath } from './rolePatterns.js';
import GivenTree from './GivenTree.jsx';
import { EntityChanges } from './PolicyHistory.jsx';
import { useNameOf } from './accessShell.js';
import { HEADING, ROLE_EDIT, WORD } from './words.js';
import { useAccessEntity } from './useAccessModel.js';
import { usePolicyEditing } from './usePolicyEditing.js';

const plural = (count, one, many = one + 's') => `${count.toLocaleString()} ${count === 1 ? one : many}`;
const THROUGH = { membership: WORD.comesWithPlace, assignment: 'given in the access policy' };
const WITHHELD = { administratorOnly: 'an administrator’s alone', ownerOnly: 'the owner’s alone', personal: 'a person’s own records', installation: 'the installation’s', other: 'kept back for another reason' };
const allOf = data => [...new Set([...data.direct, ...data.selected, ...data.inherited.map(row => row.id)])];

/** What the role holds: the server's list when it gives one, or the stored selections read as patterns. */
export function holdsOf(data, stored = null) {
  if (data.patterns) return data.patterns;
  return selectorPatterns(stored?.definition?.selectors).map(entry => ({ ...parsePattern(entry), label: patternLabel(entry), from: data.id, inherited: false }));
}

export function roleHead(data) {
  const total = data.covers?.total ?? allOf(data).length;
  const apps = data.covers?.apps ? new Set(data.covers.apps.map(row => row.app)).size : null;
  const people = data.holders.length;
  return {
    states: [data.builtIn ? 'built in' : 'custom', people ? plural(people, 'person', 'people') : 'nobody has it'],
    summary: total ? `Gives ${plural(total, 'permission')}${apps ? ` in ${plural(apps, 'app')}` : ''}${people ? ` to ${plural(people, 'person', 'people')}` : ''}.`
      : 'Gives nothing: it holds no pattern and names no permission.',
  };
}

/** "Made of": what the role is built from. Its parents, its limits and the groups it is given to. */
function MadeOf({ data, stored, editing, state, edit }) {
  const policy = editing?.policy;
  const groups = (policy?.assignments ?? []).filter(row => row.roleId === data.id && row.subject?.kind === 'group');
  const lines = stored ? limitLines(stored.content, stored.definition?.content) : [];
  const note = lines.length ? limitsNotApplied(policy?.mode) : null;
  const blocked = Boolean(editing?.lock) || Boolean(editing?.held);
  return <Section title={HEADING.madeOf}>
    {!data.builtIn && editing && <EditingLock editing={editing} />}
    {edit && state.draft && <MadeOfFields draft={state.draft} onChange={state.setDraft} policy={policy} disabled={blocked} />}
    <ul className="access-through">
      {data.builtIn && <li className="access-through__row">
        <span className="access-through__label">Kind</span>
        <span className="access-through__value">Built in. Nothing is stored for it: it is worked out from each person’s place in the household.</span>
      </li>}
      {!(edit && state.draft) && <>
        <li className="access-through__row">
          <span className="access-through__label">Parent roles</span>
          <span className="access-through__value"><LinkRun kind="role" ids={data.parents} none="none" /></span>
          <span className="access-through__state">{data.parents.length ? 'it also gives what they give' : null}</span>
        </li>
        {!data.builtIn && (lines.length ? lines.map(line => <li key={line.key} className="access-through__row">
          <span className="access-through__label">Content limit</span>
          <span className="access-through__value">{line.text}</span>
          <span className="access-through__state">{line.from}</span>
        </li>) : <li className="access-through__row">
          <span className="access-through__label">Content limits</span>
          <span className="access-through__value access__none">none: people with the role are shown whatever their permissions reach</span>
        </li>)}
      </>}
      {groups.map(row => {
        const members = (policy.groups ?? []).find(group => group.id === row.subject.id)?.personIds ?? [];
        return <li key={row.id} className="access-through__row">
          <span className="access-through__label">Given to group</span>
          <span className="access-through__value"><span className="access__id">{row.subject.id}</span>
            {row.resource && <span className="access__row-note">only on {row.resource.type} {row.resource.id}</span>}
            {members.length ? <LinkRun kind="person" ids={members} /> : <span className="access__none">nobody is in this group</span>}</span>
          {edit && <span className="access-through__edit"><Button size="compact-xs" variant="subtle" disabled={blocked} aria-label={`Take the role from group ${row.subject.id}`}
            onClick={() => editing.review({ kind: 'revoke', assignmentId: row.id })}>Remove</Button></span>}
        </li>;
      })}
    </ul>
    {note && <p className="access__row-note">{note}</p>}
    {edit && state.draft && <p className="access__retire">
      <Button size="compact-xs" variant="subtle" color="red" disabled={blocked || Boolean(state.stuck)} onClick={state.retire}>Retire this role</Button>
      {state.stuck && <span className="access__row-note">{state.stuck}</span>}
    </p>}
  </Section>;
}

/** "Gives": what the role holds, then what that covers today as the one tree. */
function Gives({ data, stored }) {
  const nameOf = useNameOf();
  const holds = holdsOf(data, stored);
  const ids = allOf(data);
  const from = new Map(data.inherited.map(row => [row.id, row.from]));
  const direct = new Set(data.direct);
  const blankets = holds.filter(entry => !entry.inherited && String(entry.pattern).endsWith('*'));
  const through = id => {
    if (direct.has(id)) return { word: 'named', node: 'named on this role' };
    if (data.selected.includes(id)) {
      // The role says which permissions it covers; which of its patterns does it is read from the path, the narrowest first.
      const path = pathOf({ id, serviceId: id.split('.')[0] }).split('.');
      const by = blankets.length === 1 ? blankets[0] : blankets.filter(entry => entry.pattern !== '*').map(entry => [entry, parsePattern(entry).prefix ?? []])
        .filter(([, prefix]) => prefix.every((part, index) => path[index] === part)).sort((a, b) => b[1].length - a[1].length)[0]?.[0];
      const word = by?.label ?? (data.builtIn ? 'its defaults' : 'a pattern');
      return { word, node: by ? <>through <span className="access__id">{by.label}</span></> : data.builtIn ? 'a default of this role' : 'through a pattern it holds' };
    }
    const parent = from.get(id);
    return parent ? { word: nameOf('role', parent) ?? parent, node: <>from <EntityLink kind="role" id={parent} /></> } : null;
  };
  const kept = Object.entries(data.covers?.withheld ?? {}).filter(([, count]) => count > 0);
  return <Section title={HEADING.gives}>
    <div role="group" aria-label="Holds">
      <h3>Holds<span className="access__count">{holds.length + (data.direct.length ? 1 : 0)}</span></h3>
      {!holds.length && !data.direct.length && <p className="access__none">{data.builtIn ? 'No pattern. It gives the defaults the contracts declare for it.' : 'Nothing of its own.'}</p>}
      <ul className="access-through access-through--holds">
        {holds.map(entry => <li key={`${entry.from}:${entry.label}`} className="access-through__row">
          <span className="access-through__value"><span className="access__id">{entry.label}</span></span>
          <span className="access-through__state">{entry.pattern === '*' ? 'everything a role can hold, and whatever is declared later'
            : String(entry.pattern).endsWith('*') ? 'and whatever is added under it later' : 'that one permission'}</span>
          {entry.inherited && <span className="access-through__edit">from <EntityLink kind="role" id={entry.from} /></span>}
        </li>)}
        {data.direct.length > 0 && <li className="access-through__row">
          <span className="access-through__value">{plural(data.direct.length, 'permission')} by name</span>
          <span className="access-through__state">nothing is added later</span>
        </li>}
      </ul>
    </div>
    <div role="group" aria-label="Covers today">
      <h3>Covers today<span className="access__count">{ids.length}</span></h3>
      <GivenTree name={`role.${data.id}`} ids={ids} through={through} none="Nothing." />
      {kept.length > 0 && <p className="access__row-note">Under its patterns by name and never a role’s: {kept.map(([reason, count]) => `${count.toLocaleString()} ${WITHHELD[reason] ?? reason}`).join(', ')}.</p>}
    </div>
    {data.denied?.length > 0 && <div role="group" aria-label="Denied">
      <h3>Denied<span className="access__count">{data.denied.length}</span></h3>
      <p className="access__job">Refused to this role, whatever else gives them.</p>
      <LinkRun kind="permission" ids={data.denied} />
    </div>}
  </Section>;
}

export function RoleView({ data, editing = null, state = null, edit = false }) {
  // Limits and older selections are part of the stored role, which the policy read carries. Built-in roles have neither.
  const stored = data.builtIn ? null : editing?.policy?.roles?.find(row => row.id === data.id) ?? null;
  const editingNow = edit && Boolean(state?.draft);
  return <>
    {state?.dropped > 0 && <p className="access__lock" role="alert">{ROLE_EDIT.dropped(state.dropped)}</p>}
    {editingNow && state.kept && <p className="access__edit-note" role="status">{ROLE_EDIT.kept}</p>}
    <MadeOf data={data} stored={stored} editing={editing} state={state} edit={edit} />
    {/* Reading, who has the role stands beside what it gives, so both answer in one screen. Editing, the picker has the width. */}
    <div className={editingNow ? undefined : 'access__beside'}>
      {editingNow ? <GivesEditing draft={state.draft} onChange={state.setDraft} policy={editing.policy} disabled={Boolean(editing.lock) || editing.held} />
        : <Gives data={data} stored={stored} />}
      <Section title={HEADING.whoHas} count={data.holders.length}>
        <PagedRows rows={data.holders} label="people" none="Nobody has this role." textOf={row => row.id}
          renderRow={row => <li key={row.id}>
            <span className="access__row-main"><EntityLink kind="person" id={row.id} /></span>
            <span className="access__row-why">{THROUGH[row.through] ?? row.through}</span>
          </li>} />
      </Section>
    </div>
    {!data.builtIn && <EntityChanges kind="role" id={data.id} />}
  </>;
}

export default function RolePage() {
  const { id } = useParams();
  const resource = useAccessEntity('role', id);
  const editing = usePolicyEditing({ onPublished: resource.reload });
  const state = useRoleDraft(editing, id);
  const [edit, setEdit] = useState(false);
  // A publish ends the edit, unless changes not yet reviewed are still in the draft: those stay on screen, in Edit.
  const shownId = useRef(id);
  useEffect(() => {
    const same = shownId.current === id;
    shownId.current = id;
    if (!same || !(state.draft && state.count > 0)) setEdit(false);
  }, [id, editing.policy?.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  // A draft dropped because the role was saved elsewhere ends the edit: the page shows the role as it now is.
  useEffect(() => { if (state.dropped > 0) setEdit(false); }, [state.dropped]);
  // Sent here from a branch of the permissions (`?give=<path>`): Edit opens with that pattern ticked, for review like any other change.
  const [params, setParams] = useSearchParams();
  const give = params.get('give');
  const ready = Boolean(give && state.can && resource.data && !resource.data.builtIn);
  useEffect(() => {
    if (!ready) return;
    setEdit(true);
    state.setDraft(tickPath(state.stored, give, true));
    setParams(previous => { const next = new URLSearchParams(previous); next.delete('give'); return next; }, { replace: true });
  }, [ready, give]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = draftChange(state, editing);
  const groups = (editing.policy?.assignments ?? []).some(row => row.roleId === id && row.subject?.kind === 'group');
  return <EntityPage kind="role" id={id} resource={resource} published={editing.published?.revision ?? null}
    dock={<ReviewDock change={change.dock} />}
    head={data => ({ ...roleHead(data),
      edit: <EditSlot can={data.builtIn ? groups && Boolean(editing.policy && !editing.lock) : state.can} on={edit} done={change.done} busy={Boolean(change.dock)}
        onEdit={() => { setEdit(true); if (!data.builtIn) state.start(); }} onCancel={() => { setEdit(false); state.leave(); }}
        reason={data.builtIn ? 'Built in' : lockWord(editing.lock) ?? (!state.stored && editing.policy ? 'Not in the policy' : null)} /> })}>
    {data => <RoleView data={data} editing={editing} state={state} edit={edit} />}
  </EntityPage>;
}
