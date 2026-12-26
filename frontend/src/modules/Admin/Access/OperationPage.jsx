import React from 'react';
import { Link, useParams } from 'react-router-dom';
import EntityPage, { EditSlot, EntityLink, LinkRun, Section } from './EntityPage.jsx';
import { EntityChanges } from './PolicyHistory.jsx';
import CallersList from './CallersList.jsx';
import { HEADING, WORD } from './words.js';
import { channelWord } from './accessLinks.js';
import RefusalsFor from './Refusals.jsx';
import { useAccessEntity } from './useAccessModel.js';
import { useExplorerCatalog } from '../Explorer/useExplorerCatalog.js';

const METHOD = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\s+(\S.*)$/;

const ACCESS_LINE = {
  protected: 'Needs a permission',
  public: 'Open to anyone. No permission is needed, so nobody is listed.',
  refused: 'Refused for everyone, so nobody is listed.',
  invalid: 'Its contract file has an error, so nothing can be said about who may use it.',
};

const count = (rows, one, many = one + 's') => `${rows.length.toLocaleString()} ${rows.length === 1 ? one : many}`;

export function operationHead(data) {
  const { people = [], screens = [], services = [] } = data.callers ?? {};
  const who = [people.length && count(people, 'person', 'people'), screens.length && count(screens, 'screen'), services.length && count(services, 'service')].filter(Boolean);
  return {
    states: [data.serviceId, data.permission?.sensitive ? 'sensitive' : null, data.unchecked ? WORD.notCovered.toLowerCase() : null],
    summary: data.access !== 'protected' ? ACCESS_LINE[data.access] ?? data.access
      : !data.action ? 'Needs a permission, and none is declared for it.'
        : `Needs ${data.action}. ${who.length ? `${who.join(', ')} can use it.` : 'Nobody can use it.'}`,
  };
}

/** The way to try a request, where this station has the API catalog. Nothing is said where it has not. */
function TryIt({ row }) {
  const { catalog } = useExplorerCatalog();
  if (row.channel !== 'http' || !catalog) return null;
  return <li className="access-through__row">
    <span className="access-through__label">Try it</span>
    <span className="access-through__value"><Link to={`/admin/developer/api-explorer?operation=${encodeURIComponent(row.id)}`}>Open this request in the API Explorer</Link></span>
  </li>;
}

export function OperationView({ data, model }) {
  const http = data.channel === 'http' ? METHOD.exec(data.operation) : null;
  return <>
    <Section title={HEADING.needs}>
      <ul className="access-through">
        {data.access === 'protected' && <li className="access-through__row">
          <span className="access-through__label">Permission</span>
          <span className="access-through__value">{data.action ? <EntityLink kind="permission" id={data.action} /> : <span className="access__none">none declared</span>}</span>
          <span className="access-through__state">{data.permission?.sensitive ? 'sensitive: no role has it by default' : null}</span>
        </li>}
        {data.access !== 'protected' && <li className="access-through__row">
          <span className="access-through__label">Permission</span>
          <span className="access-through__value">{ACCESS_LINE[data.access] ?? data.access}</span>
        </li>}
        {data.alsoNeeds?.length > 0 && <li className="access-through__row">
          <span className="access-through__label">Also needs</span>
          <span className="access-through__value"><LinkRun kind="permission" ids={data.alsoNeeds} /></span>
          <span className="access-through__state">it is inside the administration area</span>
        </li>}
        {http && <li className="access-through__row">
          <span className="access-through__label">Request</span>
          <span className="access-through__value"><span className="access__id">{http[1]}</span> <span className="access__id">{http[2]}</span></span>
        </li>}
        {data.unchecked && <li className="access-through__row">
          <span className="access-through__label">{WORD.notCovered}</span>
          <span className="access-through__value">Its handler checks its own proof, so warnings say nothing about it.</span>
        </li>}
        <TryIt row={data} />
      </ul>
    </Section>
    {data.access === 'protected' && <Section title={HEADING.whoCanUse}>
      <CallersList callers={data.callers} only={data.channel === 'http' ? null : ['people']} />
    </Section>}
    <RefusalsFor kind="operation" id={data.id} model={model} unjudged={Boolean(data.unchecked)} quiet={data.access !== 'protected'} />
    <EntityChanges kind="operation" id={data.id} permission={data.action ?? null} />
  </>;
}

export default function OperationPage() {
  const { id } = useParams();
  const resource = useAccessEntity('operation', id);
  return <EntityPage kind={data => channelWord(data.channel)} id={id} resource={resource} title={data => data.operation}
    head={data => ({ ...operationHead(data), edit: <EditSlot reason={WORD.setInCode} /> })}>
    {(data, model) => <OperationView data={data} model={model} />}
  </EntityPage>;
}
