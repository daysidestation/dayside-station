import React from 'react';
import { Checkbox, Select, TagsInput } from '@mantine/core';
import { lists, ratings, sameRating } from '../Household/ContentLimits.jsx';
import { EntityLink } from './EntityPage.jsx';
import { limitWords, parentsDisagree } from './roleSelections.js';

/** When limits are saved and not yet applied, the page says so wherever they are shown or set. */
export const limitsNotApplied = mode => (mode === 'off' || mode === 'warn'
  ? 'Content limits are saved with the role and hide nothing yet. They apply once Enforce is on, and warnings do not look at them.' : null);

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
    <p className="access__row-note">Permissions decide which apps a person can use. These decide which films, shows and photos those apps show them. Leave it empty for no limit.{note ? ` ${note}` : ''}</p>
    {fromParents.length > 0 && <p className="access__row-note">{fromParents.map(role => <span key={role.id} className="access__limits-parent">
      From <EntityLink kind="role" id={role.id} mono={false}>{role.name}</EntityLink>: {limitWords(role.content)} </span>)}
      A limit set here replaces the parent’s. Tags always hidden add up.</p>}
    {disagree.length > 0 && <p className="access__lock access__lock--problem" role="alert">The parent roles disagree about {disagree.join(' and ')}.
      Set {disagree.length > 1 ? 'them' : 'it'} here, or change the parent roles. The server refuses the role as it stands.</p>}
    {(fromParents.length > 0 || lifted) && <Checkbox size="sm" label="Lift the limits from parent roles" disabled={disabled}
      description="People with the role are shown everything their permissions reach, apart from tags that are always hidden."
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
