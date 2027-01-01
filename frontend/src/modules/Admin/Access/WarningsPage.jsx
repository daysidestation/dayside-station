import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React, { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { UnstyledButton } from '@mantine/core';
import { catalogGroups, DomainIcon } from './catalogGroups.js';
import { LoadingState } from '@/lib/ui';
import { ACCESS_API, linkTo } from './accessLinks.js';
import { AccessProblem, Figures, Section } from './EntityPage.jsx';
import { ApiList, Opens, PERIODS, PeriodNotJudged, PeriodRoutes, RefusalsOverview, useRefusals, whoScope } from './Refusals.jsx';
import { reasonText, useAccessModel, useAccessRead } from './useAccessModel.js';
import { COMMON, HEADING, KIND, WARN, WORD, capital } from './words.js';

const LIVE = WARN.live;

const figure = (value, reason) => value == null
  ? <><span className="access__unknown-figure">?</span> <span className="access__row-extra">{reasonText(reason)}</span></>
  : <b className="access__figure">{value.toLocaleString()}</b>;

const treeOf = params => `${ACCESS_API}/operation-tree?${new URLSearchParams(params)}`;

/** The APIs of one group that check for themselves. The server lists a group's APIs, a thousand at most, and marks these. */
function SelfCheckedOf({ group }) {
  const read = useAccessRead(treeOf({ channel: 'http', group: group.id, rows: 1 }), KIND.operation.many);
  const rows = (read.data?.items ?? []).filter(row => row.unchecked);
  if (read.error) return <li className="access__none">{WARN.groupUnread(group.label)}</li>;
  if (!rows.length) return null;
  return <li>
    <span className="access-selfcheck__group"><DomainIcon id={group.id} />{group.label}<span className="access__count">{rows.length}</span></span>
    <ul>{rows.map(row => <li key={row.id}><Link className="access__id" to={linkTo({ kind: 'operation', id: row.id })}>{row.operation ?? row.id}</Link></li>)}</ul>
    {read.data.total > read.data.items.length && <p className="access__row-note">{WARN.groupCut(read.data.items.length)}</p>}
  </li>;
}

/** The list behind "APIs that check for themselves": read only once it is opened, a group at a time. */
function SelfChecked() {
  const outline = useAccessRead(treeOf({ channel: 'http' }), KIND.operation.many);
  if (outline.error) return <p className="access__none">{WARN.listUnread}</p>;
  if (!outline.data) return <LoadingState componentId="SelfChecked" regionId="list" placeholder={SelfCheckedListShape} label={WARN.loading} />;
  return <ul className="access-selfcheck" id="self-checked" aria-label={WARN.selfChecked}>
    {catalogGroups(outline.data.groups).map(group => <SelfCheckedOf key={group.id} group={group} />)}
    {/* A server that marks none of them leaves the count without its list: say so, never an empty space. */}
    <li className="access-selfcheck__none">{WARN.listNone}</li>
  </ul>;
}

/** What warnings cannot vouch for, so that "nothing to fix" is never read from a gap. Each figure with a list behind it opens the list. */
export function NotCovered({ model, refusals = null, since = '24h' }) {
  const { unchecked, invalid, invalidContracts = [] } = model;
  const [open, setOpen] = useState(null);
  const listed = open === 'self-checked' && unchecked?.routes > 0;
  // The figure is the way to its list where there is one to open.
  let selfChecked = figure(unchecked?.routes, unchecked?.reasons?.routes);
  if (unchecked?.routes) {
    selfChecked = <UnstyledButton className="access__figure access__figure--opens" aria-expanded={listed} aria-controls="self-checked" aria-label={WARN.figureOf(WARN.selfChecked, unchecked.routes)}
      onClick={() => setOpen(was => (was === 'self-checked' ? null : 'self-checked'))}>{unchecked.routes.toLocaleString()}</UnstyledButton>;
  }
  const broken = invalid && invalidContracts.length ? <a className="access__figure access__figure--opens" href="#contract-errors">{invalid.toLocaleString()}</a> : null;
  // A figure stands here only when it opens its list. What is counted without a list is a sentence that says so.
  const noRule = unchecked?.withoutRule == null ? WARN.gap.noRuleUnknown(reasonText(unchecked?.reasons?.withoutRule))
    : unchecked.withoutRule ? WARN.gap.noRule(unchecked.withoutRule) : WARN.gap.noRuleNone;
  // The APIs behind a count, where the server lists them; an older server gives the count alone and the sentence stays.
  const listOf = (rows, count) => (count > 0 && Array.isArray(rows) && rows.length ? rows : null);
  const noRuleRows = listOf(unchecked?.withoutRuleRoutes, unchecked?.withoutRule);
  const undeclaredRows = listOf(unchecked?.undeclaredRoutes, unchecked?.undeclared);
  const undeclared = unchecked?.undeclared === 0 ? WARN.undeclaredNone : unchecked?.undeclared == null ? WARN.gap.undeclaredUnknown(reasonText(unchecked?.reasons?.undeclared)) : null;
  const opens = (id, count, label) => <Opens id={id} count={count} label={label} open={open} onToggle={setOpen} />;
  return <Section title={WORD.notCovered} id="not-covered" job={WARN.job}>
    <div className="access__split">
      <div>
        <h3>{WARN.inCode}</h3>
        <Figures rows={[
          [WARN.selfChecked, selfChecked],
          noRuleRows && [WARN.noRule, opens('no-rule', unchecked.withoutRule, WARN.noRule)],
          undeclaredRows && [WARN.undeclared, opens('undeclared', unchecked.undeclared, WARN.undeclared)],
          broken ? [WARN.contractApis, broken] : null,
        ]} />
        <ul className="access-gaps">
          {!noRuleRows && <li>{noRule}</li>}
          {!invalid && <li>{WARN.gap.contractsFine}</li>}
          {Boolean(invalid) && !broken && <li>{WARN.gap.contractErrors(invalid)}</li>}
          {!undeclaredRows && unchecked?.undeclared > 0 && <li>{WARN.gap.undeclaredCount(unchecked.undeclared)}</li>}
          {undeclared && <li>{undeclared}</li>}
          <li>{WARN.liveLine((LIVE[model.liveState] ?? String(model.liveState ?? '')).replace(/^./, letter => letter.toLowerCase()))}</li>
        </ul>
        {listed && <p className="access__job access-selfcheck__means">{WARN.selfCheckedMeans}</p>}
        {listed && <SelfChecked />}
        {open === 'no-rule' && noRuleRows && <ApiList id="no-rule" label={WARN.noRule} rows={noRuleRows} more={unchecked.withoutRule - noRuleRows.length} />}
        {open === 'undeclared' && undeclaredRows && <ApiList id="undeclared" label={WARN.undeclared} rows={undeclaredRows} more={unchecked.undeclared - undeclaredRows.length} />}
      </div>
      <PeriodNotJudged resource={refusals} since={since} />
    </div>
    {invalidContracts.length > 0 && <ul className="access__rows access__rows--problems" id="contract-errors" aria-label={WARN.contractErrors}>
      {invalidContracts.map(contract => <li key={contract.owner}>
        <span className="access__row-main"><span className="access__id">{contract.owner}</span>
          <span className="access__row-note">{contract.operations == null ? WARN.apisUnread : WARN.apisListed(contract.operations)}</span></span>
        <span className="access__row-why">{contract.errors?.[0] ?? WARN.fileUnread}</span>
      </li>)}
    </ul>}
    <PeriodRoutes resource={refusals} since={since} />
  </Section>;
}

/** `/admin/access/warnings`: what Enforce would refuse, and what warnings do not cover. One period for both: they are the same report. */
export default function WarningsPage() {
  const { data: model, loading, error, reload } = useAccessModel();
  // The period and the filters live in the address, so a filtered page can be linked to and Back returns to it.
  const [params, setParams] = useSearchParams();
  const set = changes => setParams(previous => {
    const next = new URLSearchParams(previous);
    for (const [key, value] of Object.entries(changes)) if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });
  const since = PERIODS.some(period => period.value === params.get('since')) ? params.get('since') : '24h';
  const setSince = value => set({ since: value === '24h' ? '' : value });
  const who = params.get('who') ?? '', api = params.get('api') ?? '', kind = params.get('class') ?? '';
  const scoped = Boolean(who || api);
  const refusals = useRefusals({ ...whoScope(who), ...(api ? { operation: api } : {}), limit: 500 }, since, Boolean(model));
  // The choices of each filter are what the whole period holds, not what the filters left.
  const whole = useRefusals({ limit: 1 }, since, Boolean(model) && scoped);
  const filter = { who, api, kind, set, options: scoped ? whole.data : refusals.data };
  const { hash } = useLocation();
  // An address that names the second part opens the page at it.
  useEffect(() => { if (hash === '#not-covered' && model) document.getElementById('not-covered')?.scrollIntoView?.({ block: 'start' }); }, [hash, Boolean(model)]); // eslint-disable-line react-hooks/exhaustive-deps
  const reading = loading && !model;
  const failed = !reading && Boolean(error || !model);
  return <div className="access access--warnings">
    <header className="access__head"><h1 className="access__title">{HEADING.warnings}</h1></header>
    {reading && <LoadingState componentId="WarningsPage" regionId="list" placeholder={WarningsPageListShape} label={COMMON.thing.model} />}
    {failed && <AccessProblem error={error} what={capital(COMMON.thing.model)} onRetry={reload} />}
    {!reading && !failed && <>
      <RefusalsOverview model={model} resource={refusals} since={since} onSince={setSince} filter={filter} />
      <NotCovered model={model} refusals={scoped ? whole : refusals} since={since} />
    </>}
  </div>;
}

function SelfCheckedListShape() {
  return <ListShape count={2} icon="check" />;
}

function WarningsPageListShape() {
  return <ListShape count={4} detail />;
}
