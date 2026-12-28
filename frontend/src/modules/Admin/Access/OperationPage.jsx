import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { Link, useLocation, useOutletContext, useParams } from 'react-router-dom';
import { inputCount } from '../../../lib/ui/keyboardModality.js';
import { httpRequest } from './endpoints.js';
import EntityPage, { EditSlot, EntityLink, Section } from './EntityPage.jsx';
import { EntityChanges } from './PolicyHistory.jsx';
import CallersList from './CallersList.jsx';
import { ACTIONS, API_PAGE, HEADING, KIND, TREE, WORD } from './words.js';
import { channelWord } from './accessLinks.js';
import RefusalsFor from './Refusals.jsx';
import { useAccessEntity } from './useAccessModel.js';
import { useAccessShell } from './accessShell.js';
import { useExplorerCatalog } from '../Explorer/useExplorerCatalog.js';
import { operationsOf } from '../Explorer/operations.mjs';


const ACCESS_LINE = API_PAGE.access;

export function operationHead(data) {
  const { people = [], screens = [], services = [] } = data.callers ?? {};
  const who = [people.length && API_PAGE.people(people.length), screens.length && API_PAGE.screens(screens.length), services.length && API_PAGE.services(services.length)].filter(Boolean);
  return {
    states: [data.serviceId, data.permission?.sensitive ? TREE.sensitiveWord : null, data.unchecked ? WORD.notCovered.toLowerCase() : null],
    summary: data.access !== 'protected' ? ACCESS_LINE[data.access] ?? data.access
      : !data.action ? API_PAGE.undeclared : API_PAGE.summary(data.action, who),
  };
}

/** The way to try a request, where this station has the API catalog. Nothing is said where it has not. */
export function TryIt({ row }) {
  const { catalog } = useExplorerCatalog();
  return <ExplorerLink row={row} catalog={catalog} />;
}

export function ExplorerLink({ row, catalog }) {
  const openApi = catalog?.openApi;
  const { byId } = useMemo(() => operationsOf(openApi), [openApi]);
  const match = byId.get(row.id);
  const { mapVisits } = useAccessShell();
  const { key } = useLocation();
  const link = useRef(null);
  const focus = 'explorer:' + row.id;
  // On Back the map can be ready before its independently verified link.
  useLayoutEffect(() => {
    const previous = mapVisits?.pending;
    const control = link.current;
    if (!control || previous?.key !== key || previous.focus !== focus) return;
    mapVisits.pending = null;
    const active = document.activeElement;
    if (previous.inputs !== inputCount() || (active !== document.body && active !== control.closest('.admin-content'))) return;
    control.focus({ preventScroll: true });
    const scroller = control.closest('.ds-chrome__main') ?? document.scrollingElement;
    if (scroller) scroller.scrollTop = previous.top;
  }, [focus, key, mapVisits, match]);
  if (row.channel !== 'http' || !match || row.invalid || row.access === 'refused') return null;
  const [method, address] = row.operation.split(' ');
  const path = address?.replace(/\{\/[:*]([A-Za-z_]\w*)\}$/, '/{$1}')
    .replace(/\/\*([A-Za-z_]\w*)$/, '/{$1}').replace(/\/\{\*([A-Za-z_]\w*)\}$/, '/{$1}')
    .replace(/:([A-Za-z_]\w*)/g, '{$1}');
  if (method !== match.operation.method || path !== match.operation.path || match.metadata.action !== row.action) return null;
  const { documentationOnly } = match;
  return <li className="access-through__row">
    <span className="access-through__label">{documentationOnly ? API_PAGE.documentation : API_PAGE.tryIt}</span>
    <span className="access-through__value">
      <Link ref={link} data-focus={focus} to={`/admin/developer/api-explorer?operation=${encodeURIComponent(match.id)}`}>
        {documentationOnly ? API_PAGE.openDocumentation : API_PAGE.openExplorer}
      </Link>
    </span>
  </li>;
}

export function OperationView({ data, model }) {
  const http = httpRequest(data);
  return <>
    <Section title={HEADING.needs}>
      <ul className="access-through">
        {data.access === 'protected' && <li className="access-through__row">
          <span className="access-through__label">{KIND.permission.one}</span>
          <span className="access-through__value">{data.action ? <EntityLink kind="permission" id={data.action} /> : <span className="access__none">{API_PAGE.noneDeclared}</span>}</span>
          <span className="access-through__state">{data.permission?.sensitive ? API_PAGE.sensitive : null}</span>
        </li>}
        {data.access !== 'protected' && <li className="access-through__row">
          <span className="access-through__label">{KIND.permission.one}</span>
          <span className="access-through__value">{ACCESS_LINE[data.access] ?? data.access}</span>
        </li>}
        {data.alsoNeeds?.map(id => <li className="access-through__row" key={id}>
          <span className="access-through__label">{ACTIONS.alsoWhen[data.additionalActionConditions?.[id]] ?? API_PAGE.alsoNeeds}</span>
          <span className="access-through__value"><EntityLink kind="permission" id={id} /></span>
          {id === 'admin.enter' && <span className="access-through__state">{API_PAGE.inAdmin}</span>}
        </li>)}
        {http && <li className="access-through__row">
          <span className="access-through__label">{API_PAGE.request}</span>
          <span className="access-through__value"><span className="access__id">{http.method}</span> <span className="access__id">{http.address}</span></span>
        </li>}
        {data.unchecked && <li className="access-through__row">
          <span className="access-through__label">{WORD.notCovered}</span>
          <span className="access-through__value">{API_PAGE.ownProof}</span>
        </li>}
        <TryIt row={data} />
      </ul>
    </Section>
    <OperationRecords data={data} model={model} />
  </>;
}

export function OperationRecords({ data, model }) {
  return <>
    {data.access === 'protected' && <Section title={HEADING.whoCanUse}>
      <CallersList callers={data.callers} only={data.channel === 'http' ? null : ['people']} />
    </Section>}
    <RefusalsFor kind="operation" id={data.id} model={model} unjudged={Boolean(data.unchecked)} quiet={data.access !== 'protected'} />
    <EntityChanges kind="operation" id={data.id} permission={data.action ?? null} />
  </>;
}

export default function OperationPage() {
  const { id } = useParams();
  const selection = useOutletContext();
  const shared = selection?.operation === id ? selection.resource : null;
  const own = useAccessEntity('operation', shared ? null : id);
  const resource = shared ?? own;
  return <EntityPage kind={data => channelWord(data.channel)} id={id} resource={resource} title={data => data.operation}
    head={data => ({ ...operationHead(data), edit: <EditSlot reason={WORD.setInCode} /> })}>
    {(data, model) => <OperationView data={data} model={model} />}
  </EntityPage>;
}
