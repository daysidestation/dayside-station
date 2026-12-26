import React from 'react';
import { Link, useParams } from 'react-router-dom';
import EntityPage, { EntityLink, Facts, LinkRun, Section } from './EntityPage.jsx';
import CallersList from './CallersList.jsx';
import { channelWord } from './accessLinks.js';
import RefusalsFor from './Refusals.jsx';
import { useAccessEntity } from './useAccessModel.js';
import { useExplorerCatalog } from '../Explorer/useExplorerCatalog.js';

const METHOD = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\s+(\S.*)$/;

const ACCESS_LINE = {
  protected: 'Needs a permission',
  public: 'Open to anyone. No permission is needed, so no callers are listed.',
  refused: 'Closed. It is refused for everyone, so no callers are listed.',
  invalid: 'Its contract file has an error, so nothing can be said about who may use it.',
};

/** Where a live request can be sent from, said honestly for this operation and this station. */
function LiveRequest({ row }) {
  const { catalog, loading } = useExplorerCatalog();
  if (row.channel !== 'http') return null;
  return <Section title="Send a live request" job="Try the request as yourself, or as another role, without leaving Admin.">
    {loading ? <p className="access__none">Checking for the API catalog…</p>
      : catalog ? <p><Link to={`/admin/developer/api-explorer?operation=${encodeURIComponent(row.id)}`}>Open this request in the API Explorer</Link></p>
        : <p className="access__none">Live requests need the API catalog, which is installed with scoped sign-in. This station does not have it.</p>}
  </Section>;
}

export function OperationView({ data, model }) {
  const http = data.channel === 'http' ? METHOD.exec(data.operation) : null;
  const view = data.channel === 'spa';
  return <>
    <Facts rows={[
      http && ['Method', <span className="access__id">{http[1]}</span>],
      http ? ['Path', <span className="access__id">{http[2]}</span>]
        : [view ? 'Route' : 'Name', <span className="access__id">{data.operation}</span>],
      ['Service', data.serviceId],
      ['Access', ACCESS_LINE[data.access] ?? data.access],
      data.access === 'protected' && ['Permission', data.action
        ? <EntityLink kind="permission" id={data.action} /> : <span className="access__none">none declared</span>],
      data.permission?.sensitive && ['Sensitive', 'Yes. No role gets this permission by default; it is granted by name.'],
      data.alsoNeeds?.length > 0 && ['Also needs', <><LinkRun kind="permission" ids={data.alsoNeeds} />
        <span className="access__row-extra">it is inside the administration area</span></>],
      data.unchecked && ['Warnings', 'Not judged. Its handler checks its own proof, so the warning judge cannot speak for it.'],
    ]} />
    {data.access === 'protected' && <Section title={view ? 'Who can open it' : 'Who can call it'}
      job={data.channel === 'http' ? 'People get here through a role or a personal grant, shared screens through an area, background services through their call list.'
        : 'People get here through a role or a personal grant.'}>
      <CallersList callers={data.callers} only={data.channel === 'http' ? null : ['people']} />
      {data.channel !== 'http' && <p className="access__decides">Shared screens and background services are worked out for HTTP requests only, so none are listed here.</p>}
    </Section>}
    {data.access === 'protected' && <RefusalsFor kind="operation" id={data.id} model={model} unjudged={Boolean(data.unchecked)} />}
    <LiveRequest row={data} />
  </>;
}

export default function OperationPage() {
  const { id } = useParams();
  const resource = useAccessEntity('operation', id);
  return <EntityPage kind={data => channelWord(data.channel)} id={id} resource={resource} title={data => data.operation}>
    {(data, model) => <OperationView data={data} model={model} />}
  </EntityPage>;
}
