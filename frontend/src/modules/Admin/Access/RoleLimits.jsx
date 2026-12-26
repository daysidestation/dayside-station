import React, { useState } from 'react';
import { Button, Checkbox, Select, TagsInput } from '@mantine/core';
import { lists, ratings, sameRating } from '../Household/ContentLimits.jsx';
import { EntityLink, Section } from './EntityPage.jsx';
import { EFFECTS, effectWords, limitLines, limitWords, orderedEffects, parentsDisagree, selectableServices, selectionKey, selectionPermissions, selectionWords } from './roleSelections.js';

/** When limits are saved and not yet applied, the page says so wherever they are shown or set. */
export const limitsNotApplied = mode => (mode === 'off' || mode === 'warn'
  ? 'Content limits are saved with the role and hide nothing yet. They apply once Enforce is on, and warnings do not judge them.' : null);

/** The whole services a custom role selects, its own and its parents', on the role's page. */
export function RoleSelections({ role }) {
  const chosen = (role.future ?? []).filter(row => row.serviceId);
  const fixed = (role.definition?.selectors ?? []).filter(row => row.includeFuture === false);
  return <Section title="Whole services" count={chosen.length + fixed.length} width="third"
    job="A selection gives the role every ordinary permission of a service that fits, and whatever that service adds later. What it gives today is listed under “By default or selection”.">
    {chosen.length + fixed.length === 0 ? <p className="access__none">none</p> : <ul className="access__rows">
      {chosen.map(row => <li key={`${row.path.join('/')}:${selectionKey(row)}`}>
        <span className="access__row-main"><span className="access__id">{row.serviceId}</span>
          <span className="access__row-note">{row.path.length === 1 ? 'chosen on this role' : <>from <EntityLink kind="role" id={row.path.at(-1)} /></>}</span></span>
        <span className="access__row-why">{selectionWords(row)}</span>
      </li>)}
      {fixed.map(row => <li key={`fixed:${selectionKey(row)}`}>
        <span className="access__row-main"><span className="access__id">{row.serviceId}</span><span className="access__row-note">chosen on this role</span></span>
        <span className="access__row-why">{selectionWords(row)} Its permissions are named in the role.</span>
      </li>)}
    </ul>}
  </Section>;
}

/** What holders of a custom role may be shown, with where each limit comes from. */
export function RoleContent({ role, mode }) {
  const lines = limitLines(role.content, role.definition?.content);
  const note = limitsNotApplied(mode);
  return <Section title="Content limits" count={lines.length} width="third"
    job="Permissions decide which apps a holder can use. These decide which films, shows and photos those apps show them.">
    {lines.length ? <ul className="access__rows">{lines.map(line => <li key={line.key}>
      <span className="access__row-main">{line.text}</span>
      <span className="access__row-why">{line.from}</span>
    </li>)}</ul> : <p className="access__none">No limit. Holders are shown whatever their permissions reach.</p>}
    {note && <p className="access__decides">{note}</p>}
  </Section>;
}

/** The whole-service selections of the role being edited: take one away, or add one. */
export function SelectionsField({ draft, onChange, permissions, allowed, disabled }) {
  const [serviceId, setServiceId] = useState(null);
  const [effects, setEffects] = useState(['read']);
  const selectors = draft.selectors ?? [];
  const next = serviceId && effects.length ? { serviceId, effects: orderedEffects(effects), includeFuture: true } : null;
  const gives = next ? selectionPermissions(next, permissions) : [];
  const withheld = gives.filter(row => !allowed.has(row.id));
  const repeated = Boolean(next && selectors.some(row => selectionKey(row) === selectionKey(next)));
  return <div>
    <p className="access__form-label">Whole services<span className="access__count">{selectors.length}</span></p>
    {selectors.length > 0 && <ul className="access__rows access__rows--edit">{selectors.map((row, index) => <li key={selectionKey(row)}>
      <span className="access__row-main"><span className="access__id">{row.serviceId}</span></span>
      <span className="access__row-why">{selectionWords(row)}
        {row.includeFuture !== false && <span className="access__row-extra">{selectionPermissions(row, permissions).length.toLocaleString()} today</span>}</span>
      <Button size="compact-xs" variant="subtle" disabled={disabled} aria-label={`Remove the selection of ${row.serviceId} that ${effectWords(row.effects)}`}
        onClick={() => onChange({ ...draft, selectors: selectors.filter((_row, at) => at !== index) })}>Remove</Button>
    </li>)}</ul>}
    <div className="access__select-row">
      <Select size="xs" aria-label="Service to select" placeholder="Select a whole service" data={selectableServices(permissions)} value={serviceId}
        onChange={setServiceId} disabled={disabled} searchable clearable comboboxProps={{ withinPortal: true }} />
      <Checkbox.Group aria-label="What the selection covers" value={effects} onChange={setEffects}>
        <span className="access__select-effects">{EFFECTS.map(([id, word]) => <Checkbox key={id} size="xs" value={id} label={word} disabled={disabled} />)}</span>
      </Checkbox.Group>
      <Button size="xs" variant="default" disabled={disabled || !next || repeated || withheld.length > 0}
        onClick={() => { onChange({ ...draft, selectors: [...selectors, next] }); setServiceId(null); }}>Add selection</Button>
    </div>
    {next && <p className="access__row-note" role="status">{repeated ? 'The role already has this selection.'
      : withheld.length ? <>This sign-in may not hand on <span className="access__id">{withheld[0].id}</span>{withheld.length > 1 ? ` and ${withheld.length - 1} more` : ''}, so the server would refuse this selection.</>
        : `${selectionWords(next)} That is ${gives.length.toLocaleString()} ${gives.length === 1 ? 'permission' : 'permissions'} today.`}</p>}
    <p className="access__row-note">A selection gives every ordinary permission of the service that fits, and whatever the service adds later.
      A permission fits when everything it does is ticked: one that reads and writes needs both. Sensitive permissions are never picked up; name those above.</p>
  </div>;
}

const clean = values => [...new Set(values.map(value => value.trim()).filter(Boolean))];

/** What holders of the role being edited may be shown. An empty form places no limit. */
export function LimitsField({ draft, onChange, roles, mode, disabled }) {
  const content = draft.content;
  const fromParents = (draft.parents ?? []).map(id => roles.find(role => role.id === id)).filter(role => role?.content);
  const disagree = parentsDisagree(draft, roles);
  const lifted = content?.unrestricted === true;
  const put = next => {
    const { content: _was, ...rest } = draft;
    onChange(next && Object.keys(next).length ? { ...rest, content: next } : rest);
  };
  const set = (key, value) => {
    const next = { ...content };
    if (value == null || value.length === 0) delete next[key]; else next[key] = value;
    // A limit and lifting the limits are two answers to the same question. Tags always hidden go with either.
    if (key !== 'blockLabels') delete next.unrestricted;
    put(next);
  };
  const note = limitsNotApplied(mode);
  return <div className="access__limits">
    <p className="access__form-label">Content limits</p>
    <p className="access__row-note">Permissions decide which apps a holder can use. These decide which films, shows and photos those apps show them. Leave it empty for no limit.{note ? ` ${note}` : ''}</p>
    {fromParents.length > 0 && <p className="access__row-note">{fromParents.map(role => <span key={role.id} className="access__limits-parent">
      From <EntityLink kind="role" id={role.id} mono={false}>{role.name}</EntityLink>: {limitWords(role.content)} </span>)}
      A limit set here replaces the parent’s. Tags always hidden add up.</p>}
    {disagree.length > 0 && <p className="access__lock access__lock--problem" role="alert">The parent roles disagree about {disagree.join(' and ')}.
      Set {disagree.length > 1 ? 'them' : 'it'} here, or change the parent roles. The server refuses the role as it stands.</p>}
    {(fromParents.length > 0 || lifted) && <Checkbox size="sm" label="Lift the limits from parent roles" disabled={disabled}
      description="Holders are shown everything their permissions reach, apart from tags that are always hidden."
      checked={lifted} onChange={event => put(event.currentTarget.checked
        ? { unrestricted: true, ...(content?.blockLabels ? { blockLabels: content.blockLabels } : {}) }
        : (content?.blockLabels ? { blockLabels: content.blockLabels } : null))} />}
    <Select size="sm" label="Highest rating" description="Films and television above it are hidden, and so is anything unrated." data={ratings} clearable placeholder="Any rating"
      value={sameRating[content?.maxRating] ?? content?.maxRating ?? null} disabled={disabled || lifted}
      onChange={value => set('maxRating', value)} comboboxProps={{ withinPortal: true }} />
    {lists.map(([key, label, description]) => <TagsInput key={key} size="sm" label={label} description={description}
      value={content?.[key] ?? []} disabled={disabled || (lifted && key !== 'blockLabels')}
      onChange={value => set(key, clean(value))} />)}
  </div>;
}
