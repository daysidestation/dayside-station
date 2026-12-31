import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Badge, Box, Button, Checkbox, Code, Grid, Group, Paper, ScrollArea, Select, SimpleGrid, Stack, Text, TextInput, Textarea, Title, PasswordInput } from '@mantine/core';
import { StateMessage } from '../../../lib/ui/states.jsx';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { copyCurl, sendExample, supportsParameter } from './request.mjs';
import { docsHandoff, requestedOperation } from './docsHandoff.mjs';
import { operationsOf } from './operations.mjs';
import { explorerControl, useExplorerCatalog } from './useExplorerCatalog.js';
import { exampleValue, requestExample, resolveReference, responseIssues, schemaValidator } from './schema.mjs';

const panel = { withBorder: true, p: 'md', radius: 'md' };
const pretty = value => JSON.stringify(value, null, 2);
const displayCode = { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 360, overflow: 'auto' };

function OperationBrowser({ rows, selected, onSelect }) {
  const [groupBy, setGroupBy] = useState('service');
  const [search, setSearch] = useState('');
  const groups = new Map();
  for (const row of rows) {
    const { operation, metadata } = row;
    const group = groupBy === 'permission' ? metadata.action ?? 'Public' : metadata.serviceId ?? operation.tags?.[0] ?? 'Public';
    if (![group, operation.path, operation.method, operation.summary, metadata.action, row.id, operation.variant]
      .some(value => value?.toLowerCase().includes(search.trim().toLowerCase()))) continue;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(row);
  }
  return <Paper {...panel} style={{ minWidth: 0 }}>
    <Stack gap="sm">
      <Title order={3}>Operations</Title>
      <Select label="Browse by" value={groupBy} allowDeselect={false} onChange={setGroupBy}
        data={[{ value: 'service', label: 'Service' }, { value: 'permission', label: 'Permission' }]} />
      <TextInput label="Search operations" value={search} onChange={event => setSearch(event.currentTarget.value)} />
      <ScrollArea.Autosize mah={570}>
        <Stack gap="md">
          {!groups.size && <Text role="status" c="dimmed">{rows.length ? 'No matching operations.' : 'No operations available.'}</Text>}
          {[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([group, entries]) => <Stack key={group} gap={4}>
            <Text size="sm" fw={600} style={{ overflowWrap: 'anywhere' }}>{group}</Text>
            {entries.map(row => <Button key={row.key} variant={selected?.key === row.key ? 'light' : 'subtle'}
              aria-pressed={selected?.key === row.key} onClick={() => onSelect(row)} fullWidth h="auto" py="xs"
              styles={{ inner: { justifyContent: 'flex-start' }, label: { whiteSpace: 'normal', textAlign: 'left' } }}>
              <Stack gap={2} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <Text size="xs" fw={700}>{row.operation.method} · {row.operation.summary ?? row.operation.operationId}{row.operation.variant && ` · ${row.operation.variant}`}</Text>
                <Text size="xs" ff="monospace" c="dimmed">{row.operation.path}</Text>
              </Stack>
            </Button>)}
          </Stack>)}
        </Stack>
      </ScrollArea.Autosize>
    </Stack>
  </Paper>;
}

function ResultDecision({ result, action }) {
  const resource = result.resource;
  return <Stack gap={4}>
    <Text size="sm" style={{ overflowWrap: 'anywhere' }}>Permission: {action ?? 'Public'}</Text>
    {resource && <Text size="sm" style={{ overflowWrap: 'anywhere' }}>Checked resource: {resource.type} · {resource.id}</Text>}
    {resource?.type === 'router' && result.unmetConditions?.includes('verified_resource') &&
      <Text size="sm" c="dimmed">The requested record still needs verification at dispatch.</Text>}
    <Group gap="xs"><Badge color={result.conditional ? 'yellow' : result.effect === 'allow' ? 'green' : 'red'}>
      {result.conditional ? `Conditional · ${result.effect}` : result.effect}</Badge><Text size="sm">{result.reason}</Text></Group>
    {result.policyRevision !== undefined && <Text size="xs" c="dimmed">Policy revision {result.policyRevision}</Text>}
    <Text size="sm" fw={600}>Grant sources</Text>
    {(result.sources ?? []).length ? result.sources.map(source => <Text key={source} size="sm">{source}</Text>) : <Text size="sm" c="dimmed">None</Text>}
    {(result.roleSources ?? []).map((row, index) => <Text key={index} size="xs">{row.source?.kind} · {(row.paths ?? []).map(path => path.join(' → ')).join(', ')}</Text>)}
    {(result.unmetConditions ?? []).map(condition => <Text key={condition} size="sm">Required condition: {condition}</Text>)}
    {(result.exceptions ?? []).map(row => <Text key={row.id} size="sm">Exception {row.id} · {row.effect}</Text>)}
    {(result.mandatoryLimits ?? []).map(row => <Text key={row.id} size="sm">Mandatory limit {row.id} · {row.effect}</Text>)}
  </Stack>;
}

function Simulation({ allowed, result, busy, onSimulate, role, setRole, metadata, blocked }) {
  const isLookup = action => metadata.additionalActionConditions?.[action] === 'tag_lookup';
  const tap = metadata.additionalActions?.some(isLookup);
  return <Paper {...panel}><Stack gap="sm">
    <Title order={3}>Simulation</Title>
    <Text size="sm" c="dimmed">Explain access using the current browser session or a hypothetical role. No operation is executed.</Text>
    {allowed ? <><TextInput label="Simulated role ID (optional)" value={role} onChange={event => setRole(event.currentTarget.value)} />
      <Group><Button variant="light" loading={busy} disabled={blocked} onClick={onSimulate}>Simulate access</Button></Group></>
      : <Text size="sm">Simulation permission unavailable.</Text>}
    {result?.error && <Alert role="alert" color="red">{result.error}</Alert>}
    {result?.data && <>
      {tap && <Text fw={600}>Ordinary tap</Text>}
      <ResultDecision result={result.data} action={metadata.action} />
    </>}
    {result?.data?.additionalPermissions?.decisions?.map(decision => <Paper key={decision.action} {...panel}>
      <Text fw={600}>{isLookup(decision.action) ? 'Optional tag lookup' : 'Additional permission'}</Text>
      <ResultDecision result={decision} action={decision.action} /></Paper>)}
    {result?.data?.additionalPermissions?.unresolved && <Text size="sm">Additional permissions could not be resolved.</Text>}
    {result?.requestId && <Text size="xs" c="dimmed">Simulation request ID: {result.requestId}</Text>}
  </Stack></Paper>;
}

function Assumption({ identity, active, details, busy, error, requestId, onIssue, onExit }) {
  const [role, setRole] = useState('');
  const [subject, setSubject] = useState(identity.accountId);
  const [type, setType] = useState('app');
  const [id, setId] = useState('admin');
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState('5');
  return <Paper {...panel}><Stack gap="sm">
    <Title order={3}>Live assumption</Title>
    <Text size="sm" c="dimmed">Requires separately granted permission, recent sign-in and server approval for this exact resource.</Text>
    {active ? <>
      {details ? <>
        <Badge color="orange">Assumed role</Badge>
        <Text size="sm">{details.roleId} · {details.subjectId} · {details.resource.type}/{details.resource.id}</Text>
        <Text size="sm">Expires {new Date(active.expiresAt).toLocaleTimeString()}</Text>
      </> : <Text size="sm">Exit the previous assumption before sending a request.</Text>}
      <Group><Button color="orange" variant="light" loading={busy} onClick={onExit}>Exit assumption</Button></Group></>
      : <>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput label="Assumed role ID" value={role} onChange={e => setRole(e.currentTarget.value)} />
          <TextInput label="Subject account ID" value={subject} onChange={e => setSubject(e.currentTarget.value)} />
          <TextInput label="Resource type" value={type} onChange={e => setType(e.currentTarget.value)} />
          <TextInput label="Resource ID" value={id} onChange={e => setId(e.currentTarget.value)} />
        </SimpleGrid>
        <Select label="Duration" value={minutes} allowDeselect={false} onChange={setMinutes}
          data={[{ value: '1', label: '1 minute' }, { value: '5', label: '5 minutes' }, { value: '15', label: '15 minutes' }]} />
        <Textarea label="Reason for assumption" value={reason} maxLength={256} onChange={e => setReason(e.currentTarget.value)} />
        <Group><Button variant="light" color="orange" loading={busy} disabled={![role, subject, type, id, reason].every(value => value.trim())}
          onClick={() => onIssue({ roleId: role, subjectId: subject, resource: { type, id, householdId: identity.householdId }, reason, expiresAt: Date.now() + Number(minutes) * 60000 })}>Request assumption</Button></Group>
      </>}
    {error && <Alert color="red" role="alert">{error}</Alert>}
    {requestId && <Text size="xs" c="dimmed">Assumption request ID: {requestId}</Text>}
  </Stack></Paper>;
}

function ResponsePanel({ result }) {
  if (!result) return null;
  return <Paper {...panel}><Stack gap="sm">
    <Title order={3}>Response</Title>
    {result.error ? <Alert color="red" role="alert">{result.error}</Alert> : <>
      <Group><Badge color={result.status < 400 ? 'green' : 'red'} size="lg">HTTP {result.status}</Badge>
        <Text size="sm">{Math.round(result.elapsedMs)} ms</Text></Group>
      {result.requestId && <Text size="sm">Request ID: {result.requestId}</Text>}
      {Object.entries(result.headers).map(([name, value]) => <Text key={name} size="xs" style={{ overflowWrap: 'anywhere' }}>{name}: {value}</Text>)}
      {result.issues.length > 0 && <Alert color="yellow" role="alert" title="Schema mismatches">{result.issues.map(issue => <Text key={issue} size="sm">{issue}</Text>)}</Alert>}
      <Code block style={displayCode}>{pretty(result.body)}</Code>
    </>}
  </Stack></Paper>;
}

function initialFields(row) {
  const selector = row?.metadata.selector;
  return {
    fields: selector && selector.in !== 'body' ? { [selector.name]: String(selector.value) } : {},
    body: selector?.in === 'body' ? pretty({ [selector.name]: selector.value }) : '',
  };
}

function Workspace({ catalog, identity, wanted, assumption, setAssumption }) {
  const document = catalog.openApi;
  const { rows, byId } = useMemo(() => operationsOf(document), [document]);
  const validate = useMemo(() => schemaValidator(document), [document]);
  const [handoff] = useState(() => wanted === null ? null : docsHandoff(wanted, rows, catalog));
  const [selected, setSelected] = useState(() => handoff?.status === 'unavailable' ? null : byId.get(wanted) ?? null);
  const [fields, setFields] = useState(() => initialFields(selected).fields);
  const [bodyText, setBodyText] = useState(() => initialFields(selected).body);
  const [exampleSummary, setExampleSummary] = useState('');
  const missing = wanted !== null && !selected;
  const [mode, setMode] = useState('session');
  const [token, setToken] = useState('');
  const [role, setRole] = useState('');
  const [simulation, setSimulation] = useState(null);
  const [result, setResult] = useState(null);
  const [confirmed, setConfirmed] = useState(null);
  const [notice, setNotice] = useState('');
  const [assumptionDetails, setAssumptionDetails] = useState(null);
  const [assumptionRequestId, setAssumptionRequestId] = useState(null);
  const [assumptionError, setAssumptionError] = useState('');
  const [assumptionBusy, setAssumptionBusy] = useState(false);
  const [busy, setBusy] = useState(null);
  const pending = useRef(null);
  const assumptionPending = useRef(null);
  useEffect(() => () => { pending.current?.abort(); assumptionPending.current?.abort(); }, []);

  function invalidate() {
    pending.current?.abort();
    pending.current = null;
    setBusy(null);
    setConfirmed(null);
    setSimulation(null);
    setResult(null);
    setNotice('');
  }
  useEffect(() => {
    if (!assumption?.handle) return;
    const timer = setTimeout(() => {
      invalidate();
      // An issued role still in use expires normally. A retained handle
      // becomes a local lock so expiry cannot silently enable session sends.
      setAssumption(assumptionDetails ? null : { expired: true });
      setAssumptionDetails(null);
      if (assumptionDetails) setAssumptionError('Assumption expired. Select current session or request a new assumption.');
    }, Math.max(0, assumption.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [assumption, assumptionDetails]);

  const { operation, metadata } = selected?.documentationOnly ? {} : selected ?? {};
  const requestBody = resolveReference(document, operation?.requestBody);
  const media = requestBody?.content?.['application/json'];
  const assumptionControl = ['explorer.assumption.issue', 'explorer.assumption.revoke'].includes(operation?.operationId);
  const mutation = !metadata?.effects?.length || metadata.effects.some(effect => effect !== 'read');
  const linked = selected && selected.id === wanted;
  const needsConfirmation = mutation || linked;
  const permitted = id => catalog.permissions.some(permission => permission.id === id);
  const canAssume = permitted('explorer.assume');
  const localLock = assumption && (!canAssume || assumption.expired);
  const errors = [];
  const params = {};
  let unsupportedInput = false;
  for (const parameter of operation?.parameters ?? []) {
    const raw = fields[parameter.name];
    if (raw === undefined || raw === '') {
      if (parameter.required) errors.push(`${parameter.name} is required.`);
      continue;
    }
    if (!supportsParameter(parameter)) {
      unsupportedInput = true;
      errors.push(`${parameter.name} cannot be supplied in Explorer.`);
      continue;
    }
    try {
      const type = resolveReference(document, parameter.schema)?.type;
      const value = !type || type === 'string' ? raw : JSON.parse(raw);
      params[parameter.name] = value;
      const issue = validate(parameter.schema, value, parameter.name);
      if (issue) errors.push(issue);
    } catch { errors.push(`${parameter.name} has an invalid value.`); }
  }
  let body;
  if (requestBody && !media) errors.push('This request media type is unsupported.');
  if (media && bodyText.trim()) {
    try {
      body = JSON.parse(bodyText);
      const issue = validate(media.schema, body, 'JSON body');
      if (issue) errors.push(issue);
    } catch { errors.push('JSON body is invalid.'); }
  } else if (requestBody?.required) errors.push('JSON body is required.');
  const selector = metadata?.selector;
  if (selector && (selector.in === 'body' ? body?.[selector.name] : params[selector.name]) !== selector.value) errors.push('The selected operation variant requires its documented selector.');
  const signature = JSON.stringify([selected?.key, fields, bodyText, mode, token, assumption?.handle, identity.householdId, identity.accountId, identity.sessionId]);
  // A handle issued for the previous selection is kept only for explicit exit.
  const credentialsReady = !assumptionBusy && (assumption
    ? mode === 'assumption' && !!assumptionDetails && assumption.expiresAt > Date.now()
    : mode === 'session' || (mode === 'token' && !!token.trim()));
  const valid = !!operation && !errors.length;

  function choose(row) {
    invalidate();
    setSelected(row);
    setExampleSummary('');
    setAssumptionDetails(null);
    setAssumptionRequestId(null);
    setAssumptionError('');
    assumptionPending.current?.abort();
    assumptionPending.current = null;
    setAssumptionBusy(false);
    if (assumption || row.documentationOnly) setMode('session');
    if (row.documentationOnly) setToken('');
    const defaults = initialFields(row);
    setFields(defaults.fields);
    setBodyText(defaults.body);
  }
  function discardLocalHandle() {
    invalidate();
    setAssumption(null);
  }

  function loadExample() {
    invalidate();
    const values = {};
    for (const parameter of operation.parameters) {
      if (!supportsParameter(parameter)) continue;
      const value = exampleValue(document, parameter);
      if (value !== undefined) values[parameter.name] = typeof value === 'string' ? value : pretty(value);
    }
    if (selector && selector.in !== 'body') values[selector.name] = String(selector.value);
    const example = requestExample(document, media, selector);
    setFields(values);
    setExampleSummary(example.summary ?? '');
    setBodyText(example.value === undefined ? '' : pretty(example.value));
  }
  async function run(kind) {
    if (!operation || unsupportedInput || busy || pending.current || assumptionPending.current || (kind === 'send' && (assumptionControl || !valid || !credentialsReady || (needsConfirmation && confirmed !== signature)))) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(kind);
    if (kind === 'send') { setResult(null); setConfirmed(null); }
    else setSimulation(null);
    try {
      if (kind === 'send') {
        const response = await sendExample({ operation, params, body, token: mode === 'token' ? token : undefined,
          handle: mode === 'assumption' ? assumption.handle : undefined, signal: controller.signal });
        if (!controller.signal.aborted) setResult({ ...response, issues: responseIssues(document, operation, response, validate) });
      } else {
        const targetParams = Object.fromEntries(Object.entries(params).filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value)));
        if (selector) targetParams[selector.name] = selector.value;
        const response = await explorerControl('explain', { method: 'POST', body: {
          operationId: operation['x-dayside-iam'].registeredOperationId ?? operation.operationId,
          variant: operation.variant, params: targetParams, ...(role.trim() && { roleId: role.trim() }),
        }, signal: controller.signal });
        if (!controller.signal.aborted) setSimulation(response.ok ? response : { requestId: response.requestId, error: `Simulation refused (HTTP ${response.status}).` });
      }
    } catch {
      if (!controller.signal.aborted) (kind === 'send' ? setResult : setSimulation)({ error: 'Request unavailable.' });
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(null); }
    }
  }
  async function changeAssumption(input) {
    if (assumptionPending.current) return;
    invalidate();
    setAssumptionError('');
    setAssumptionRequestId(null);
    setAssumptionBusy(true);
    const exitingHandle = assumption?.handle;
    if (!input) setMode('session');
    const controller = new AbortController();
    assumptionPending.current = controller;
    try {
      const response = await explorerControl('assumption', { method: input ? 'POST' : 'DELETE', body: input,
        handle: input ? undefined : exitingHandle, signal: controller.signal });
      if (controller.signal.aborted) return;
      setAssumptionRequestId(response.requestId);
      if (!response.ok || (input && typeof response.data?.opaqueHandle !== 'string')) {
        setAssumptionError(`Assumption ${input ? 'refused' : 'exit refused'} (HTTP ${response.status}).`);
        return;
      }
      setToken('');
      setAssumptionDetails(input ? { roleId: input.roleId, subjectId: input.subjectId, resource: input.resource } : null);
      setAssumption(input ? { expiresAt: input.expiresAt, handle: response.data.opaqueHandle } : null);
      setMode(input ? 'assumption' : 'session');
    } catch {
      if (!controller.signal.aborted) setAssumptionError('Assumption request unavailable.');
    } finally {
      if (assumptionPending.current === controller) {
        assumptionPending.current = null;
        setAssumptionBusy(false);
      }
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(copyCurl(operation, params, body));
      setNotice('Redacted cURL copied.');
    } catch { setNotice('Could not copy cURL.'); }
  }

  return <Stack gap="md">
    <Grid align="flex-start" gutter="md">
      <Grid.Col span={{ base: 12, lg: 4 }}><OperationBrowser rows={rows} selected={selected} onSelect={choose} /></Grid.Col>
      <Grid.Col span={{ base: 12, lg: 8 }}><Stack style={{ minWidth: 0 }}>
        <Paper {...panel}><Stack gap="sm">
          <Title order={3}>Request</Title>
          {missing && <>
            <Text role="status">This operation is unavailable.</Text>
            <Text size="sm">It may be missing or restricted. Choose an available operation from the list.</Text>
          </>}
          {linked && <Text size="sm" role="status" style={{ overflowWrap: 'anywhere' }}>
            {handoff.status === 'mismatch' && (handoff.installed && handoff.published
              ? 'The documentation covers a different software revision. '
              : 'This station cannot verify the documentation revision. ')}
            {handoff.installed && `Installed revision ${handoff.installed}. `}
            {handoff.href && <a href={handoff.href} referrerPolicy="no-referrer" rel="noreferrer">Open documentation</a>}
            {!handoff.href && 'Review the installed request schema before sending.'}
          </Text>}
          {selected?.documentationOnly && <>
            <Text fw={600}>Documentation only. This request cannot be sent from Explorer.</Text>
            <Text>{selected.operation.method} {selected.operation.path}</Text>
            <Text>{selected.operation.summary ?? selected.id}</Text>
            {selected.operation.description && <Text>{selected.operation.description}</Text>}
            <details><summary>Request and response schemas</summary>
              <Code block style={displayCode}>{pretty({ parameters: selected.operation.parameters,
                requestBody: selected.operation.requestBody, responses: selected.operation.responses })}</Code>
            </details>
          </>}
          {!selected && !missing && <Text c="dimmed">Select an operation to inspect and execute.</Text>}
          {operation && <>
            <Group gap="xs"><Badge>{operation.method}</Badge><Badge color={mutation ? 'orange' : 'green'}>{metadata.effects?.join(', ') || 'Unclassified effect'}</Badge></Group>
            <Text ff="monospace" fw={600} style={{ overflowWrap: 'anywhere' }}>{operation.path}</Text>
            <Text size="sm">{operation.summary ?? operation.operationId}</Text>
            {operation.description && <Text size="sm">{operation.description}</Text>}
            <Text size="sm">Permission: {metadata.action ?? 'Public'} · Target type: {metadata.resourceType ?? 'Public'}</Text>
            <Paper p="sm" bg="var(--mantine-color-default-hover)" radius="sm">
              <Text size="sm" fw={600}>Target</Text>
              <Text size="xs" style={{ overflowWrap: 'anywhere' }}>{window.location.origin}{operation.path.replace(/\{([^}]+)\}/g, (placeholder, name) => fields[name] || placeholder)}</Text>
              <Text size="xs" c="dimmed">Household {identity.householdId}</Text>
            </Paper>
            <Text size="xs" c="dimmed">Security: {(operation.security ?? []).map(requirement => Object.keys(requirement).join(' + ') || 'Public').join(' or ') || 'Unspecified'}</Text>
            {operation.parameters.map(parameter => <TextInput key={parameter.name} label={`${parameter.name} (${parameter.in})`} required={parameter.required}
              description={parameter.description} value={fields[parameter.name] ?? ''} onChange={event => { invalidate(); setFields({ ...fields, [parameter.name]: event.currentTarget.value }); }} />)}
            {media && <Textarea label="JSON body" value={bodyText} minRows={5} autosize maxRows={14} onChange={event => { invalidate(); setBodyText(event.currentTarget.value); }} />}
            <Group><Button variant="light" onClick={loadExample}>Load example</Button></Group>
            {exampleSummary && <Text size="sm">{exampleSummary}</Text>}
            <details><summary>Request and response schemas</summary><Code block style={displayCode}>{pretty({ parameters: operation.parameters, requestBody, responses: operation.responses })}</Code></details>
            {localLock && <Alert color="yellow">
              <Text size="sm">{assumption.expired
                ? 'The previous assumption expired. Choose Continue to use your browser session.'
                : 'You can no longer end the previous assumption on the server. Forget it in this browser to continue. This won’t send a request.'}</Text>
              <Button variant="light" onClick={discardLocalHandle}>
                {assumption.expired ? 'Continue with browser session' : 'Forget previous assumption'}
              </Button>
            </Alert>}
            <Select label="Authentication" value={mode} allowDeselect={false} disabled={!!assumption || assumptionBusy} onChange={value => { invalidate(); setMode(value); setToken(''); }}
              data={[{ value: 'session', label: 'Current browser session' }, { value: 'token', label: 'Memory-only bearer token' }, ...(mode === 'assumption' ? [{ value: 'assumption', label: 'Assumed role' }] : [])]} />
            {mode === 'token' && <PasswordInput label="Bearer token" autoComplete="off" value={token} onChange={event => { invalidate(); setToken(event.currentTarget.value); }} />}
            <Text size="sm">Effective caller: {mode === 'assumption' ? assumptionDetails?.subjectId ?? 'Assumption expired' : mode === 'token' ? 'Bearer token subject' : identity.accountId}</Text>
            {errors.length > 0 && <Alert color="yellow" role="alert" title="Request validation">{errors.map(error => <Text key={error} size="sm">{error}</Text>)}</Alert>}
            {assumptionControl && <Text size="sm">Use the Live assumption controls to issue or revoke a handle.</Text>}
            {needsConfirmation && !assumptionControl && <Checkbox label="Confirm this exact request and its effects" checked={confirmed === signature}
              disabled={!valid || !credentialsReady || !!busy} onChange={event => setConfirmed(event.currentTarget.checked ? signature : null)} />}
            <Group>
              <Button loading={busy === 'send'} disabled={assumptionControl || !valid || !credentialsReady || !!busy || (needsConfirmation && confirmed !== signature)} onClick={() => run('send')}>Send request</Button>
              <Button variant="light" disabled={!valid} onClick={copy}>Copy redacted cURL</Button>
            </Group>
            {notice && <Text role="status" size="sm">{notice}</Text>}
          </>}
        </Stack></Paper>
        <ResponsePanel result={result} />
        {operation && <Simulation metadata={metadata} blocked={unsupportedInput} allowed={permitted('explorer.simulate')} busy={busy === 'simulate'} role={role}
          setRole={value => { invalidate(); setRole(value); }} result={simulation} onSimulate={() => run('simulate')} />}
        {!missing && !selected?.documentationOnly && canAssume && !localLock &&
          <Assumption key={selected?.key} identity={identity} active={assumption} details={assumptionDetails}
            busy={assumptionBusy} error={assumptionError} requestId={assumptionRequestId}
            onIssue={changeAssumption} onExit={() => changeAssumption()} />}
      </Stack></Grid.Col>
    </Grid>
  </Stack>;
}

function RoutedExplorer() {
  const { search, key } = useLocation();
  return <Explorer search={search} locationKey={key} />;
}

export default function ApiExplorer() {
  return useInRouterContext() ? <RoutedExplorer /> : <Explorer search={window.location.search} />;
}

function Explorer({ search, locationKey }) {
  const wanted = requestedOperation(search);
  const read = useExplorerCatalog(JSON.stringify([locationKey, wanted]));
  return <ExplorerSession key={read.viewer} read={read} wanted={wanted} />;
}

function ExplorerSession({ read, wanted }) {
  const { catalog, identity, generation, status, requestId, loading, retry } = read;
  // Only the handle and its expiry survive a catalog read. The issuing
  // workspace owns the role, resource and subject and clears them on selection.
  const [assumption, setAssumption] = useState(null);
  const auth = useContext(PublicAuthContext)?.data;
  const accessOff = Boolean(auth) && auth.sessionMode !== 'scoped';
  return <Box style={{ minWidth: 0 }}><Stack gap="md">
    <Title order={2}>API Explorer</Title>
    {accessOff ? <StateMessage title="Live requests need the API catalog"
      detail="The catalog is installed with scoped sign-in, which this station does not use. Every API, the permission it needs and who can call it are in the Access view.">
      <a href="/admin/access?kind=operation">Browse the APIs in Access</a>
    </StateMessage>
      : loading ? <Text role="status">Loading authorized operations…</Text> : catalog ? <Workspace key={generation} catalog={catalog} identity={identity} wanted={wanted}
        assumption={assumption} setAssumption={setAssumption} />
      : <Alert color="red" role="alert" title={status === 403 || status === 401 ? 'API Explorer access denied' : 'API Explorer unavailable'}>
        {status === 404 ? 'The Explorer is unavailable on this installation.' : !identity ? 'Sign in on this station to use Explorer.' : 'An authorized Explorer session is required.'}
        {requestId && <Text size="xs">Catalog request ID: {requestId}</Text>}
        <Group mt="xs"><Button variant="light" onClick={retry}>Retry</Button></Group>
      </Alert>}
  </Stack></Box>;
}
