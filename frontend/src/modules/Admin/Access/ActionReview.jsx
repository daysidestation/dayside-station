import React, { useState } from 'react';
import { surveyKey, surveyPageSize, validSurveyPage } from '../../../../../shared/contracts/accessSurvey.mjs';
import { ACCESS_API } from './accessLinks.js';
import { Partition } from './useActionCatalog.js';
import { NativeSelect, UnstyledButton } from '@mantine/core';
import { useSearchParams } from 'react-router-dom';
import { CATALOG_REVIEW, COMMON, capital } from './words.js';

const pageSize = 100;
const keys = ['review', 'domain', 'resourceScope', 'channel', 'issues', 'page'];

function reviewRows(catalog, model, details) {
  const survey = model.unchecked;
  const rows = catalog.operations.map(entry => {
    const scope = entry.invalid ? 'unknown' : entry.access === 'public' || entry.access === 'refused' ? 'none'
      : catalog.byPermission.get(entry.action)?.scope ?? 'unknown';
    const issues = [];
    if (entry.invalid) issues.push('invalid');
    else if (scope === 'unknown') issues.push('missing');
    if (entry.unchecked) issues.push('unchecked');
    return { ...entry, scope, issues };
  });
  const indexed = new Map(rows.map(row => [row.id, row]));
  const orphaned = new Map();
  const selfChecked = new Set(rows.filter(row => row.unchecked && row.channel === 'http').map(row => row.operation));
  let partial = survey?.routes !== selfChecked.size || rows.some(row => !row.owner);
  for (const contract of model.invalidContracts ?? []) {
    const found = rows.filter(row => row.invalid && row.owner === contract.owner).length;
    if (found && found === contract.operations) continue;
    partial = true;
    orphaned.set(contract.owner, { owner: contract.owner, group: 'unknown', scope: 'unknown', channel: 'unknown', issues: ['invalid'] });
  }
  if (details) {
    const seen = new Set();
    partial ||= !details.complete;
    for (const selector of details.items) {
      const key = surveyKey(selector);
      const known = indexed.get(selector.id);
      const exact = known && surveyKey(known) === key && !known.invalid;
      if (seen.has(key) || !exact || !selector.owner || !selector.surfaceId) partial = true;
      seen.add(key);
      const row = exact ? known : { ...selector, id: null, group: 'unknown', scope: 'unknown', issues: [] };
      row.surveyKey = key;
      row.issues.push(...selector.causes);
      if (!exact) orphaned.set(key, row);
    }
    for (const cause of ['undeclared', 'withoutRule']) {
      const affected = details.items.filter(row => row.causes.includes(cause));
      if (new Set(affected.map(row => row.operation ?? row.unresolvedRoute)).size !== survey[cause]) partial = true;
    }
  } else {
    // An older server supplies only the bounded Warnings sample.
    for (const cause of ['undeclared', 'withoutRule']) {
      const reports = survey?.[cause + 'Routes'] ?? [];
      if (survey?.[cause] !== reports.length) partial = true;
      for (const report of reports) {
        const operation = report.method + ' ' + report.path;
        const selectors = report.selectors?.length ? report.selectors : [report];
        if (!report.selectorCount || report.selectorCount !== selectors.length) partial = true;
        for (const selector of selectors) {
          const key = JSON.stringify([operation, selector.surfaceId, selector.variant, selector.id]);
          const known = indexed.get(selector.id);
          if (!known || !selector.surfaceId || known.operation !== operation) partial = true;
          const row = known ?? orphaned.get(key) ?? {
            ...selector, operation, group: 'unknown', scope: 'unknown', channel: 'http', issues: [],
          };
          if (!row.issues.includes(cause)) row.issues.push(cause);
          if (!known) orphaned.set(key, row);
        }
      }
    }
  }
  return { rows, orphaned: [...orphaned.values()], partial };
}

function Filter({ label, value, options, rows, field, choose }) {
  const counts = new Map();
  for (const row of rows) counts.set(row[field], (counts.get(row[field]) ?? 0) + 1);
  return <NativeSelect unstyled rightSection={<></>} label={label} value={value} onChange={event => choose(event.target.value)}>
      <option value="">{CATALOG_REVIEW.count(CATALOG_REVIEW.all, rows.length)}</option>
      {Object.entries(options).map(([id, name]) => <option value={id} key={id}>{CATALOG_REVIEW.count(name, counts.get(id) ?? 0)}</option>)}
      {value && !Object.hasOwn(options, value) && <option value={value}>{CATALOG_REVIEW.unknown}</option>}
  </NativeSelect>;
}

function ReviewList({ catalog, model, params, update, retry }) {
  const [received, receive] = useState(new Map());
  const total = model.unchecked?.discrepancyCount;
  const readers = [];
  const details = Number.isSafeInteger(total) && total >= 0 ? { items: [], complete: true } : null;
  let pending = false;
  for (let offset = 0; details && offset < total; offset += surveyPageSize) {
    const path = ACCESS_API + '/operation-tree?survey=1&offset=' + offset;
    readers.push(<Partition key={path} part={{ path }} generation={model} receive={receive} />);
    const read = received.get(path);
    if (read?.generation !== model || read.loading) pending = true;
    else if (!read.error && validSurveyPage(read.data, offset, total)) details.items.push(...read.data.discrepancies);
    else details.complete = false;
  }
  if (pending) return <>{readers}<p role="status">{CATALOG_REVIEW.loading}</p></>;
  const { rows, orphaned, partial } = reviewRows(catalog, model, details);
  const domain = params.get('domain') || '';
  const scope = params.get('resourceScope') || '';
  const channel = params.get('channel') ?? 'http';
  const issues = params.get('issues') === '1';
  const matchesDomain = row => !domain || row.group === domain;
  const matchesScope = row => !scope || row.scope === scope;
  const matchesChannel = row => !channel || row.channel === channel;
  const discrepancies = [...rows.filter(row => row.issues.length), ...orphaned];
  const base = issues ? discrepancies : rows;
  const matches = base.filter(row => matchesDomain(row) && matchesScope(row) && matchesChannel(row));
  const problems = discrepancies.filter(row => matchesDomain(row) && matchesScope(row) && matchesChannel(row));
  const domains = Object.fromEntries(catalog.groups.map(group => [group.id, group.label || capital(group.id)]));
  if (orphaned.length) domains.unknown = CATALOG_REVIEW.unknown;
  const page = Math.max(1, Math.min(Math.ceil(matches.length / pageSize), Math.floor(Number(params.get('page'))) || 1));
  const start = (page - 1) * pageSize;
  return <>
    {readers}
    <p>{CATALOG_REVIEW.note}</p>
    {partial && <div role="status">{CATALOG_REVIEW.survey} <UnstyledButton unstyled onClick={retry}>{COMMON.retry}</UnstyledButton></div>}
    <div className="access-catalog-review__filters">
      <Filter label={CATALOG_REVIEW.channel} value={channel} field="channel" options={CATALOG_REVIEW.channels}
        rows={base.filter(row => matchesDomain(row) && matchesScope(row))} choose={value => update({ channel: value })} />
      <Filter label={CATALOG_REVIEW.domain} value={domain} field="group" options={domains}
        rows={base.filter(row => matchesChannel(row) && matchesScope(row))} choose={value => update({ domain: value })} />
      <Filter label={CATALOG_REVIEW.scope} value={scope} field="scope" options={CATALOG_REVIEW.scopes}
        rows={base.filter(row => matchesChannel(row) && matchesDomain(row))} choose={value => update({ resourceScope: value })} />
      <UnstyledButton unstyled aria-pressed={issues} onClick={() => update({ issues: issues ? '' : '1' })}>{CATALOG_REVIEW.count(CATALOG_REVIEW.issues, problems.length)}</UnstyledButton>
      <UnstyledButton unstyled onClick={() => update({}, true)}>{CATALOG_REVIEW.reset}</UnstyledButton>
    </div>
    {!matches.length ? <p role="status">{CATALOG_REVIEW.empty}</p> : <>
      <div className="access-catalog-review__filters">
        <UnstyledButton unstyled disabled={!start} onClick={() => update({ page: page - 1 })}>{CATALOG_REVIEW.previous}</UnstyledButton>
        <span role="status" data-review-page={page}>{CATALOG_REVIEW.position(start + 1, Math.min(start + pageSize, matches.length), matches.length)}</span>
        <UnstyledButton unstyled disabled={start + pageSize >= matches.length} onClick={() => update({ page: page + 1 })}>{CATALOG_REVIEW.next}</UnstyledButton>
      </div>
      {matches.slice(start, start + pageSize).map((row, index) => <article key={start + index} data-variant={row.id} data-survey={row.surveyKey}>
        <div><strong>{CATALOG_REVIEW.variant}</strong> <code>{row.id || CATALOG_REVIEW.unknown}{row.surfaceId && ' · ' + row.surfaceId}{row.variant && '~' + row.variant}</code><br /><code>{row.unresolvedRoute ? CATALOG_REVIEW.withheld(row.unresolvedRoute) : row.operation}</code></div>
        <div>{CATALOG_REVIEW.channels[row.channel]} · {domains[row.group]} · {CATALOG_REVIEW.scopes[row.scope]} · {row.access}<br />
          {CATALOG_REVIEW.owner} <code>{row.owner || CATALOG_REVIEW.unknown}</code></div>
        {row.issues.map(cause => <div className="access-catalog-review__issue" key={cause}>
          <strong>{CATALOG_REVIEW.status}</strong> {cause === 'unchecked' ? CATALOG_REVIEW.check : CATALOG_REVIEW.pending} · <strong>{CATALOG_REVIEW.cause}</strong> {CATALOG_REVIEW[cause][0]}
          <br /><strong>{CATALOG_REVIEW.action}</strong> {CATALOG_REVIEW[cause][1]}
        </div>)}
      </article>)}
    </>}
  </>;
}

export function ActionReview({ catalog, model, active, retry }) {
  const [params, setParams] = useSearchParams();
  const open = params.get('review') === '1';
  function update(patch, reset = false) {
    const next = new URLSearchParams(params);
    if (reset) keys.forEach(key => next.delete(key));
    next.delete('page');
    next.set('review', '1');
    for (const [key, value] of Object.entries(patch)) {
      if (value || key === 'channel') next.set(key, value);
      else next.delete(key);
    }
    setParams(next);
  }
  return <div className="access-catalog-review">
    <div className="access-catalog-review__filters">
      <span>{CATALOG_REVIEW.outline(active?.label)}</span>
      <UnstyledButton unstyled aria-expanded={open} onClick={() => update(open ? { review: '' } : {}, open)}>{open ? CATALOG_REVIEW.close : CATALOG_REVIEW.open}</UnstyledButton>
    </div>
    {open && <ReviewList {...{ catalog, model, params, update, retry }} />}
  </div>;
}
