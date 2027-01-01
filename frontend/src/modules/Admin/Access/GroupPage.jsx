import { FormShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button, Checkbox, Select, TextInput } from '@mantine/core';
import { LoadingState } from '@/lib/ui';
import { GROUPS_PATH, LIST_PATH, NEW_GROUP_PATH, linkTo } from './accessLinks.js';
import EntityPage, { EditSlot, EntityLink, PagedRows, Section, Standing } from './EntityPage.jsx';
import { EditingLock, ReviewDock, lockWord, policyChange } from './ChangeReview.jsx';
import GivenTree from './GivenTree.jsx';
import { EntityChanges } from './PolicyHistory.jsx';
import RefusalsFor from './Refusals.jsx';
import { useAccessShell, useNameOf, useTyped } from './accessShell.js';
import { cannotGiveGroup, choosable, coveredBy, groupIdOf, groupName, madeHere, nameTaken, roleChoices, roleName, rolesOfGroup } from './groups.js';
import { newAssignmentId, usePolicyEditing } from './usePolicyEditing.js';
import { useNewGroup } from './useNewGroup.js';
import { COMMON, GROUP, HEADING, INDEX, PERSON, VERB, WORD, savedNow } from './words.js';
import './Access.scss';

/** Whether a person signs in, from the summary's own list; null when it does not say. */
function useSignsIn() {
  const { model } = useAccessShell();
  return id => model?.index?.people?.find(row => row.id === id)?.signIn ?? null;
}

/**
 * Who is in a group, as a choice: a box for everybody who can be in one, then
 * the others with why not. Somebody in the group who could not be chosen now
 * keeps a box, so they can be taken out; the person signed in never has one.
 */
function PeoplePicker({ policy, chosen, onChange, was = [], disabled }) {
  const nameOf = useNameOf();
  const { can, cannot } = choosable(policy, useSignsIn());
  const called = id => nameOf('person', id) ?? id;
  const leaving = cannot.filter(row => was.includes(row.id) && row.why !== GROUP.cannot.self);
  const box = (id, note = null) => <Checkbox key={id} size="sm" disabled={disabled} checked={chosen.includes(id)}
    label={<>{called(id)}{called(id) !== id && <span className="access__id access-people__id">{id}</span>}{note && <span className="access-people__note">{note}</span>}</>}
    onChange={event => onChange(event.currentTarget.checked ? [...chosen, id] : chosen.filter(other => other !== id))} />;
  const reasons = new Map();
  for (const row of cannot.filter(entry => !leaving.includes(entry))) reasons.set(row.why, [...reasons.get(row.why) ?? [], called(row.id)]);
  return <div className="access-people">
    <div className="access-people__choice" role="group" aria-label={GROUP.choose}>
      {can.map(id => box(id))}
      {leaving.map(row => box(row.id, `${row.why}; ${GROUP.inAlready}`))}
      {!can.length && !leaving.length && <p className="access__none">{GROUP.noneCan}</p>}
    </div>
    {reasons.size > 0 && <div className="access-people__cannot" role="group" aria-label={GROUP.cannotTitle}>
      <h3>{GROUP.cannotTitle}</h3>
      <p className="access__job">{GROUP.onlyAdults}</p>
      <ul>{[...reasons].map(([why, people]) => <li key={why}>{GROUP.cannotLine(people, why)}</li>)}</ul>
    </div>}
  </div>;
}

/** "Made of": the name, which never changes, and the roles the group is given. In Edit a role is given or taken, each straight to the review. */
function MadeOf({ policy, group, editing, edit }) {
  const rows = rolesOfGroup(policy, group.id);
  const reason = cannotGiveGroup(policy, group);
  const options = roleChoices(policy, new Set(rows.map(row => row.roleId)));
  const blocked = Boolean(editing.lock) || editing.held;
  const standing = ['warn', 'off'].includes(policy.mode) ? savedNow(policy.mode) : WORD.inForce;
  const mine = reason === GROUP.youAreIn;
  return <Section title={HEADING.madeOf}>
    <EditingLock editing={editing} />
    {edit && <p className="access__edit-note">{policy.mode === 'warn' ? GROUP.editNote : GROUP.editNoteEnforce}</p>}
    <ul className={`access-through${edit ? ' access-through--edit' : ''}`}>
      <li className="access-through__row">
        <span className="access-through__label">{GROUP.name}</span>
        <span className="access-through__value">{groupName(group.id) ?? <span className="access__id">{group.id}</span>}
          <span className="access-through__note">{madeHere(group.id) ? GROUP.nameOnce : GROUP.notMadeHere}</span></span>
      </li>
      {rows.map(row => <li key={row.id} className="access-through__row">
        <span className="access-through__label">{GROUP.role}</span>
        <span className="access-through__value"><EntityLink kind="role" id={row.roleId} mono={false}>{roleName(policy, row.roleId)}</EntityLink>
          <Standing here={edit}>{standing}</Standing>
          {row.resource && <span className="access-through__note">{PERSON.onlyOn(row.resource)}</span>}</span>
        <Standing here={!edit}>{standing}</Standing>
        {edit && <span className="access-through__control"><Button size="compact-xs" variant="subtle" disabled={blocked || mine} aria-label={GROUP.removeRole(roleName(policy, row.roleId))}
          onClick={() => editing.review({ kind: 'revoke', assignmentId: row.id })}>{COMMON.remove}</Button></span>}
      </li>)}
      {!rows.length && !edit && <li className="access-through__row">
        <span className="access-through__label">{GROUP.column.roles}</span>
        <span className="access-through__value access__none">{COMMON.none}</span>
      </li>}
      {edit && <li className="access-through__row access-through__row--add">
        <span className="access-through__label">{GROUP.role}</span>
        <span className="access-through__value">
          <Select size="xs" className="access-through__give" aria-label={GROUP.roleToGive} placeholder={options.length ? GROUP.giveRole : GROUP.noOtherRole} data={options}
            value={null} disabled={blocked || Boolean(reason) || !options.length} searchable comboboxProps={{ withinPortal: true }}
            onChange={roleId => { if (roleId) editing.review(givingRole(group.id, roleId)); }} />
          {reason && <span className="access-through__note">{reason}</span>}
          {!reason && options.some(option => option.bound) && <span className="access-through__note">{PERSON.boundNote}</span>}
        </span>
      </li>}
    </ul>
  </Section>;
}
const givingRole = (id, roleId) => ({ kind: 'assign', assignment: { id: newAssignmentId(), roleId, subject: { kind: 'group', id }, resource: null } });

function Gives({ policy, group }) {
  const from = coveredBy(policy, rolesOfGroup(policy, group.id).map(row => row.roleId));
  const through = id => { const role = from.get(id); return role ? { word: roleName(policy, role), node: <>{COMMON.through} <EntityLink kind="role" id={role} /></> } : null; };
  return <Section title={HEADING.gives} count={from.size || undefined}>
    <GivenTree name={`group.${group.id}`} ids={[...from.keys()]} plain through={through} none={GROUP.gives} />
  </Section>;
}

function WhoHas({ policy, group, edit, chosen, onChange, disabled }) {
  // A role somebody in the group cannot use as things stand is said beside them.
  const idle = id => (policy.unavailableAssignments ?? []).filter(row => row.groupId === group.id && row.personId === id).map(row => roleName(policy, row.roleId));
  return <Section title={HEADING.whoHas} count={edit ? chosen.length : group.personIds.length}>
    {edit ? <PeoplePicker policy={policy} was={group.personIds} chosen={chosen} onChange={onChange} disabled={disabled} />
      : <PagedRows rows={group.personIds.map(id => ({ id }))} label={INDEX.column.people} none={GROUP.nobody} textOf={row => row.id}
        renderRow={row => <li key={row.id}>
          <span className="access__row-main"><EntityLink kind="person" id={row.id} /></span>
          {idle(row.id).length > 0 && <span className="access__row-why">{idle(row.id).join(', ')}: {GROUP.idle}</span>}
        </li>} />}
  </Section>;
}

/** What is chosen, kept as who joins and who leaves: a policy read again under it moves the group and not the choice. */
function useMembersDraft(group) {
  const [draft, setDraft] = useState({ add: [], remove: [] });
  const now = group?.personIds ?? [];
  const add = draft.add.filter(id => !now.includes(id)), remove = draft.remove.filter(id => now.includes(id));
  return {
    count: add.length + remove.length, chosen: [...now.filter(id => !remove.includes(id)), ...add],
    choose: next => setDraft({ add: next.filter(id => !now.includes(id)), remove: now.filter(id => !next.includes(id)) }),
    clear: () => setDraft({ add: [], remove: [] }),
  };
}

/** `/admin/access/group/:id`. The policy is where a group is read from: it has no projection of its own. */
export default function GroupPage() {
  const { id } = useParams();
  return <OneGroup key={id} id={id} />;
}

function OneGroup({ id }) {
  const editing = usePolicyEditing();
  const { policy, lock } = editing;
  const nameOf = useNameOf();
  const { model } = useAccessShell();
  const group = policy?.groups?.find(row => row.id === id) ?? null;
  const members = useMembersDraft(group);
  useTyped(members.count > 0);
  const [edit, setEdit] = useState(false);
  const status = policy?.groups ? 404 : lock?.reason === 'refused' ? 403 : 503;
  const resource = { data: group, loading: editing.loading, error: group ? null : { status, why: GROUP.unknown }, reload: editing.reload };
  // A publish ends the edit, unless people chosen and not yet reviewed are still there.
  const seen = useRef(policy?.revision);
  useEffect(() => {
    const before = seen.current;
    seen.current = policy?.revision;
    if (before != null && before !== policy?.revision && !members.count) setEdit(false);
  }, [policy?.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sent here to change the group (`?edit=1`), or to give it the role its making could not (`?give=<role>`): that opens in the review.
  const [params, setParams] = useSearchParams();
  const give = params.get('give');
  const wanted = Boolean(give || params.get('edit') === '1');
  const settled = Boolean(policy && group);
  useEffect(() => {
    if (!wanted || !settled) return;
    if (!lock) {
      setEdit(true);
      const can = give && !cannotGiveGroup(policy, group) && !rolesOfGroup(policy, id).some(row => row.roleId === give) && roleChoices(policy).some(role => role.value === give && !role.disabled);
      if (can) editing.review(givingRole(id, give));
    }
    setParams(previous => { const next = new URLSearchParams(previous); next.delete('give'); next.delete('edit'); return next; }, { replace: true });
  }, [wanted, settled]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = policyChange(editing, { nameFor: nameOf });
  const pending = !change.dock && members.count > 0;
  const dock = pending ? { state: 'pending', count: members.count, onCancel: members.clear,
    onReview: () => editing.review({ kind: 'saveGroup', group: { id, personIds: members.chosen } }) }
    : editing.failure?.kind === 'stale' && members.count > 0 ? { ...change.dock, text: GROUP.kept } : change.dock;
  return <EntityPage kind="group" id={id} resource={resource} dock={<ReviewDock change={dock} />}
    head={data => {
      const roles = [...new Set(rolesOfGroup(policy, id).map(row => row.roleId))];
      return { name: groupName(id), states: [data.personIds.length ? GROUP.people(data.personIds.length) : GROUP.nobodyIn, roles.length ? INDEX.roles(roles.length) : GROUP.noRoles],
        summary: GROUP.summary(data.personIds.length, roles.map(role => roleName(policy, role)), coveredBy(policy, roles).size),
        edit: <EditSlot can={!lock} on={edit} done={change.done} busy={Boolean(change.dock)} reason={lockWord(lock)}
          onEdit={() => setEdit(true)} onCancel={() => { setEdit(false); members.clear(); editing.cancel(); }} /> };
    }}>
    {data => <>
      <MadeOf policy={policy} group={data} editing={editing} edit={edit} />
      <div className={edit ? undefined : 'access__beside'}>
        <Gives policy={policy} group={data} />
        <WhoHas policy={policy} group={data} edit={edit} chosen={members.chosen} onChange={members.choose} disabled={editing.held || Boolean(lock)} />
      </div>
      <RefusalsFor kind="group" id={id} model={model} published={editing.published?.revision ?? null} />
      <EntityChanges kind="group" id={id} />
    </>}
  </EntityPage>;
}

/** What was saved when a new group could not be finished, and the way on from there. */
function Unfinished({ flow, policy }) {
  const { outcome, id, roleId } = flow;
  const name = groupName(id), role = roleId ? roleName(policy, roleId) : null;
  if (outcome.kind === 'unsure') return <div className="access-dock access-dock--problem" role="alert">
    <p>{GROUP.unsure(name)}</p>
    <div className="access__actions"><Button size="xs" loading={flow.busy} onClick={flow.check}>{GROUP.check}</Button></div>
  </div>;
  const unsure = outcome.why === 'unsure';
  return <div className="access-dock access-dock--problem" role="alert">
    <p>{unsure ? GROUP.halfUnsure(name, role) : <>{GROUP.half(name)} {GROUP.halfWhy(role, outcome.why)}</>}</p>
    <div className="access__actions">
      {!unsure && <Button size="xs" component={Link} to={`${linkTo({ kind: 'group', id })}?give=${encodeURIComponent(roleId)}`}>{GROUP.giveNow}</Button>}
      <Link to={linkTo({ kind: 'group', id })}>{GROUP.open}</Link>
    </div>
  </div>;
}

const EMPTY = { name: '', personIds: [], roleId: null };
/** `/admin/access/groups/new`: a group, its people and perhaps a role, in one review. */
export function NewGroupPage() {
  const editing = usePolicyEditing();
  const flow = useNewGroup(editing);
  const navigate = useNavigate();
  const nameOf = useNameOf();
  const [draft, setDraft] = useState(EMPTY);
  const { policy } = editing;
  const id = groupIdOf(draft.name);
  // Once it is made the id is taken by the group itself.
  const made = flow.at === 'done';
  useTyped(draft !== EMPTY && !made);
  const over = made || Boolean(flow.outcome);
  const taken = over || flow.at === 'publishing' ? null : nameTaken(id, policy);
  const put = part => setDraft(now => ({ ...now, ...part }));
  // Undo is a restore of the revision before the group, reviewed like any other: the page's own editor does it.
  const undoing = Boolean(editing.preview || editing.busy || editing.failure || editing.published);
  const change = policyChange(undoing ? editing : flow, { nameFor: nameOf });
  const reviewing = flow.preview && !undoing ? { ...change.dock, when: <>{change.dock.when}{flow.roleId && <p className="access__review-detail">{GROUP.twoSteps}</p>}</> } : change.dock;
  const dock = reviewing ? (flow.failure?.kind === 'stale' && !undoing ? { ...reviewing, text: GROUP.kept } : reviewing)
    : over || undoing ? null : { state: 'pending', label: GROUP.aNew, blocked: !id ? GROUP.needsName : taken && GROUP.needsAnother,
      onReview: () => flow.create({ id, personIds: draft.personIds, roleId: draft.roleId }), onCancel: () => navigate(LIST_PATH.person) };
  const blocked = flow.held || Boolean(editing.lock);
  const undone = Boolean(editing.published);
  return <div className="access access--entity">
    <div className="access__page">
      <header className="access__head access-head">
        <p className="access__kind">{GROUP.one}</p>
        <div className="access-head__top">
          <h1 className="access__name access__name--words">{GROUP.new}</h1>
          <EditSlot done={change.done} busy={Boolean(change.dock)} />
        </div>
        <p className="access-head__summary">{GROUP.newJob}</p>
      </header>
      {editing.loading ? <LoadingState componentId="NewGroupPage" regionId="form"
        placeholder={NewGroupPageFormShape} label={COMMON.thing.policy} /> : <>
        <EditingLock editing={editing} />
        {made && !undone && <p className="access__decides" role="status">{flow.roleId ? GROUP.madeWith(groupName(flow.id), roleName(policy, flow.roleId)) : GROUP.made(groupName(flow.id))}{' '}
          <Link to={linkTo({ kind: 'group', id: flow.id })}>{GROUP.open}</Link></p>}
        {over && <p className="access__decides"><Button size="xs" variant="default" disabled={Boolean(dock) || flow.at === 'unsure'}
          onClick={() => { flow.cancel(); editing.dismiss(); setDraft(EMPTY); }}>{GROUP.another}</Button></p>}
        {policy && (!editing.lock || editing.lock.kept) && !over && <>
          <Section title={HEADING.madeOf}>
            <div className="access__form access__form--role">
              <TextInput label={GROUP.name} placeholder={GROUP.namePlaceholder} value={draft.name} required disabled={blocked} error={taken}
                description={id ? <>{GROUP.shownAs(groupName(id))} <span className="access__id">{id}</span>. {GROUP.cannotRename}</> : GROUP.nameHint}
                onChange={event => put({ name: event.currentTarget.value })} />
              <Select label={GROUP.role} description={GROUP.roleHint} placeholder={GROUP.noRole} data={roleChoices(policy)} value={draft.roleId} clearable searchable
                disabled={blocked} comboboxProps={{ withinPortal: true }} onChange={roleId => put({ roleId })} />
            </div>
          </Section>
          <Section title={HEADING.whoHas} count={draft.personIds.length || undefined}>
            <PeoplePicker policy={policy} chosen={draft.personIds} onChange={personIds => put({ personIds })} disabled={blocked} />
          </Section>
        </>}
        {flow.outcome && <Unfinished flow={flow} policy={policy} />}
        {(!editing.lock || editing.lock.kept) && <ReviewDock change={dock} />}
      </>}
    </div>
  </div>;
}

function GroupTable({ policy, groups }) {
  const { lock } = useAccessShell();
  const canChange = policy.canChange && !lock;
  const run = (ids, kind, called) => ids.map((id, index) => <React.Fragment key={id}>{index > 0 && ', '}<Link to={linkTo({ kind, id })}>{called(id)}</Link></React.Fragment>);
  const nameOf = useNameOf();
  return <table className="access-index access-index--group">
    <thead><tr><th scope="col">{GROUP.column.group}</th><th scope="col">{GROUP.column.people}</th><th scope="col">{GROUP.column.roles}</th>{canChange && <td />}</tr></thead>
    <tbody>{groups.map(group => {
      const roles = [...new Set(rolesOfGroup(policy, group.id).map(row => row.roleId))];
      const name = groupName(group.id);
      return <tr key={group.id}>
        <th scope="row"><Link className={name ? 'access-index__name' : 'access-index__name access__id'} to={linkTo({ kind: 'group', id: group.id })}>{name ?? group.id}</Link></th>
        <td className={group.personIds.length ? undefined : 'access-index__quiet'}>{group.personIds.length ? run(group.personIds, 'person', id => nameOf('person', id) ?? id) : GROUP.nobodyIn}</td>
        <td className={roles.length ? undefined : 'access-index__quiet'}>{roles.length ? run(roles, 'role', id => roleName(policy, id)) : GROUP.noRoles}</td>
        {canChange && <td className="access-index__edit"><Link to={`${linkTo({ kind: 'group', id: group.id })}?edit=1`} aria-label={INDEX.edit(name ?? group.id)}>{VERB.edit}</Link></td>}
      </tr>;
    })}</tbody>
  </table>;
}

function GroupNotice({ state, retry }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (state !== 'waiting') { setSlow(false); return; }
    const timer = setTimeout(() => setSlow(true), 200);
    return () => clearTimeout(timer);
  }, [state]);
  if (state === 'waiting') return slow ? <p className="access__none" role="status">{GROUP.loading}</p> : null;
  return <div className="access-groups__notice" role={state === 'changed' ? 'status' : 'alert'}>
    <span>{state === 'changed' ? GROUP.changed : GROUP.unread}</span>
    {retry && <Button size="xs" variant="default" onClick={retry}>{COMMON.retry}</Button>}
  </div>;
}

// Keep the page from jumping while the rows refresh. A removed link should
// leave the keyboard at this heading, without pulling the list up again.
function useGroupPosition(state, policy) {
  const ref = useRef(null), heading = useRef(null), focused = useRef(null), height = useRef(0);
  const waiting = state === 'waiting';
  useLayoutEffect(() => {
    if (!ref.current) return;
    if (!waiting) height.current = ref.current.offsetHeight;
    if (focused.current && !focused.current.isConnected && document.activeElement === document.body) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [waiting, policy, state]);
  const props = { ref, 'aria-busy': waiting, style: waiting ? { minHeight: height.current } : undefined,
    onFocusCapture: event => { focused.current = event.target; } };
  return { props, heading };
}

/** The household's groups, under the table of people. Those not made on these pages stand apart, by id. */
export function GroupsPart({ policy, state, retry }) {
  const { lock } = useAccessShell();
  const { props, heading } = useGroupPosition(state, policy);
  const { hash, key } = useLocation();
  const scrolled = useRef(null);
  useEffect(() => {
    if (state === 'waiting' || scrolled.current === key || hash !== GROUPS_PATH.slice(GROUPS_PATH.indexOf('#'))) return;
    props.ref.current?.scrollIntoView?.({ block: 'start' });
    scrolled.current = key;
  }, [state, hash, key, props.ref]);
  const groups = policy?.groups ?? [];
  const own = groups.filter(group => madeHere(group.id)), others = groups.filter(group => !madeHere(group.id));
  return <section {...props} className="access-index__areas access-groups" aria-label={GROUP.many}>
    <div className="access-groups__head"><h2 ref={heading} tabIndex={-1}>{GROUP.many}{policy && <span className="access__count">{groups.length}</span>}</h2>
      {policy?.canChange && !lock && <Link className="access-list__new" to={NEW_GROUP_PATH}>{GROUP.new}</Link>}</div>
    <p className="access__job">{GROUP.job}</p>
    {!policy ? <GroupNotice state={state} retry={retry} /> : !own.length && <p className="access__none">{GROUP.none}</p>}
    {own.length > 0 && <GroupTable policy={policy} groups={own} />}
    {others.length > 0 && <div role="group" aria-label={GROUP.others} className="access-groups__others">
      <h3>{GROUP.others}</h3><p className="access__job">{GROUP.othersJob}</p>
      <GroupTable policy={policy} groups={others} />
    </div>}
  </section>;
}

/** The groups in the list beside an open person or group: the names, the open one marked, and the way to a new one. */
export function GroupsInPane({ policy, state, retry, current }) {
  const { lock } = useAccessShell();
  const { props, heading } = useGroupPosition(state, policy);
  const groups = policy?.groups ?? [];
  if (state === 'ready' && (!policy || (!groups.length && !policy.canChange))) return null;
  return <div {...props} className="access-pane__more" role="group" aria-label={GROUP.many}>
    <div className="access-pane__head">
      <Link ref={heading} className="access-pane__title" to={GROUPS_PATH}>{GROUP.many}</Link>{policy && <span className="access__count">{groups.length}</span>}
      {policy?.canChange && !lock && <Link className="access-pane__new" to={NEW_GROUP_PATH} aria-current={current === null ? 'page' : undefined}>{GROUP.new}</Link>}
    </div>
    {!policy && <GroupNotice state={state} retry={retry} />}
    <ul className="access-pane__rows">{groups.map(group => <li key={group.id}>
      <Link to={linkTo({ kind: 'group', id: group.id })} aria-current={group.id === current ? 'page' : undefined}>
        <span className={groupName(group.id) ? 'access-pane__name' : 'access-pane__name access__id'}>{groupName(group.id) ?? group.id}</span>
        <span className="access-pane__fact">{group.personIds.length ? GROUP.people(group.personIds.length) : GROUP.nobodyIn}</span>
      </Link></li>)}</ul>
  </div>;
}

function NewGroupPageFormShape() {
  return <FormShape count={4} />;
}
