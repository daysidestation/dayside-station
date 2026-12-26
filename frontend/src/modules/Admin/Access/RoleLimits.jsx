import React, { useState } from 'react';
import { Button, Checkbox, Select, TagsInput } from '@mantine/core';
import { lists, ratings, sameRating } from '../Household/ContentLimits.jsx';
import { EntityLink } from './EntityPage.jsx';
import { limitWords, parentsDisagree } from './roleSelections.js';
import { ROLE_EDIT } from './words.js';

/** When limits are saved and not yet applied, the page says so wherever they are shown or set. */
export const limitsNotApplied = mode => (mode === 'off' || mode === 'warn'
  ? 'Content limits are saved with the role and hide nothing yet. They apply once Enforce is on, and warnings do not look at them.' : null);

const clean = values => [...new Set(values.map(value => value.trim()).filter(Boolean))];

/** Said beside the parent roles, where the disagreement was made: the server refuses the role until it is settled. */
export function ParentsDisagree({ draft, roles }) {
  const disagree = parentsDisagree(draft, roles);
  return disagree.length ? <p className="access__lock access__lock--problem" role="alert">{ROLE_EDIT.disagree(disagree)}</p> : null;
}

/**
 * What holders of the role being edited may be shown, under the picker. An
 * empty form places no limit, and a role with none and none to inherit has
 * one line that says so until somebody sets one.
 */
export function LimitsField({ draft, onChange, roles, mode, disabled }) {
  const content = draft.content;
  const fromParents = (draft.parents ?? []).map(id => roles.find(role => role.id === id)).filter(role => role?.content);
  const disagree = parentsDisagree(draft, roles);
  const [opened, setOpened] = useState(false);
  if (!content && !fromParents.length && !disagree.length && !opened) {
    return <div className="access__limits access__limits--none" role="group" aria-label={ROLE_EDIT.limits}>
      <span className="access__form-label">{ROLE_EDIT.limits}</span>
      <span className="access__row-note">{ROLE_EDIT.noLimits}</span>
      <Button size="compact-xs" variant="default" disabled={disabled} onClick={() => setOpened(true)}>{ROLE_EDIT.setLimits}</Button>
    </div>;
  }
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
  return <div className="access__limits" role="group" aria-label={ROLE_EDIT.limits}>
    <p className="access__form-label">{ROLE_EDIT.limits}</p>
    <p className="access__row-note">Permissions decide which apps a person can use. These decide which films, shows and photos those apps show them. Leave it empty for no limit.{note ? ` ${note}` : ''}</p>
    {fromParents.length > 0 && <p className="access__row-note">{fromParents.map(role => <span key={role.id} className="access__limits-parent">
      From <EntityLink kind="role" id={role.id} mono={false}>{role.name}</EntityLink>: {limitWords(role.content)} </span>)}
      A limit set here replaces the parent’s. Tags always hidden add up.</p>}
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
