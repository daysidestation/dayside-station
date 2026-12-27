import React, { useState } from 'react';
import { Button, Checkbox, Select, TagsInput } from '@mantine/core';
import { lists, ratings, sameRating } from '../Household/ContentLimits.jsx';
import { EntityLink } from './EntityPage.jsx';
import { limitWords, parentsDisagree } from './roleSelections.js';
import { ROLE_EDIT } from './words.js';

/** When limits are saved and not yet applied, the page says so wherever they are shown or set. */
export const limitsNotApplied = mode => (mode === 'off' || mode === 'warn' ? ROLE_EDIT.limitsNotApplied : null);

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
    <p className="access__row-note">{ROLE_EDIT.limitsJob}{note ? ` ${note}` : ''}</p>
    {fromParents.length > 0 && <p className="access__row-note">{fromParents.map(role => <span key={role.id} className="access__limits-parent">
      {ROLE_EDIT.limitsFrom} <EntityLink kind="role" id={role.id} mono={false}>{role.name}</EntityLink>: {limitWords(role.content)} </span>)}
      {ROLE_EDIT.limitsReplace}</p>}
    {(fromParents.length > 0 || lifted) && <Checkbox size="sm" label={ROLE_EDIT.lift} disabled={disabled}
      description={ROLE_EDIT.liftJob}
      checked={lifted} onChange={event => put(event.currentTarget.checked
        ? { unrestricted: true, ...(content?.blockLabels ? { blockLabels: content.blockLabels } : {}) }
        : (content?.blockLabels ? { blockLabels: content.blockLabels } : null))} />}
    <Select size="sm" label={ROLE_EDIT.rating} description={ROLE_EDIT.ratingJob} data={ratings} clearable placeholder={ROLE_EDIT.anyRating}
      value={sameRating[content?.maxRating] ?? content?.maxRating ?? null} disabled={disabled || lifted}
      onChange={value => set('maxRating', value)} comboboxProps={{ withinPortal: true }} />
    {lists.map(([key, label, description]) => <TagsInput key={key} size="sm" label={label} description={description}
      value={content?.[key] ?? []} disabled={disabled || (lifted && key !== 'blockLabels')} readOnly={disabled || (lifted && key !== 'blockLabels')}
      onChange={value => set(key, clean(value))} />)}
  </div>;
}
