import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { Link } from 'react-router-dom';
import { IconArrowRight, IconChevronRight } from '@tabler/icons-react';
import { ActionRules, Outcome, RuleDetails, additionalChecks, titleOf } from './ActionRules.jsx';
import { endpoints, httpRequest } from './endpoints.js';
import { PermissionRecords } from './PermissionPage.jsx';
import { OperationRecords, ExplorerLink } from './OperationPage.jsx';
import { useAccessEntity } from './useAccessModel.js';
import { DisclosureRefusal, useAccessShell } from './accessShell.js';
import { isRefusal } from './accessLock.js';
import { AccessProblem } from './EntityPage.jsx';
import { ACTIONS, API_PAGE, COMMON, HEADING, KIND, capital } from './words.js';

const channels = ['http', 'cli', 'job', 'ws'];
// Only a registered contract guarantees that its ID and variant exclude ~.
const variantOf = row => {
  if (row.invalid || row.access === 'invalid') return '';
  if (typeof row.variant === 'string') return row.variant;
  const split = row.id.indexOf('~');
  return split > 0 && split === row.id.lastIndexOf('~') ? row.id.slice(split + 1) : '';
};
const permissionFor = (entry, catalog) => entry.access === 'protected' && !entry.invalid ? catalog.byPermission.get(entry.action) : null;
const related = (id, catalog) => catalog.byPermission.get(id)?.label || id;

// A refused read temporarily hides the whole map. Keep the disclosure and
// its reader above that boundary so a successful policy check can show Retry.
export function useRecords({ state, selection, model, catalog, catalogAttempt, blocked, inline }) {
  const { saves, openings } = useAccessShell();
  const [opened, setOpened] = useState(null);
  const { kind = 'permission', id = '' } = opened ?? {};
  const key = JSON.stringify([kind, id]);
  // A wide action can show both disclosures. Only the one explicitly opened
  // and still visible owns the reader, including on a return from All roles.
  const visible = state[kind] === id && (kind === 'operation' || !state.operation || inline);
  const open = selection.kind !== 'roles' && Boolean(id) && visible;
  const [attempt, setAttempt] = useState(0);
  const [denied, setDenied] = useState(null);
  const verified = useRef(null);
  const revision = model ? model.policyRevision : verified.current?.revision;
  const visit = JSON.stringify([key, saves, openings, attempt]);
  const refusal = denied?.visit === visit ? denied.error : null;
  // An explicit catalog retry can replace the callers without a policy change.
  const generation = JSON.stringify([visit, revision, catalogAttempt]);
  useLayoutEffect(() => {
    if (catalog && model) verified.current = { generation, revision };
  }, [catalog, model, generation, revision]);
  const waiting = !catalog && verified.current?.generation !== generation;
  const read = useAccessEntity(kind, open ? id : null, {
    // A save advances before the model arrives. Wait for the matching
    // catalog on a new revision, but keep a verified reader mounted through
    // brief outline gaps while the same revision is being checked again.
    generation, paused: blocked || waiting || Boolean(refusal), follows: false, reopens: false,
  });
  const refuse = error => setDenied({ visit, error });
  if (!refusal && read.error?.status === 403) refuse(read.error);
  const result = refusal ? { ...read, error: refusal, data: null } : read;
  return { opened: open ? opened : null, toggle: setOpened, read: result, refuse, retry: () => setAttempt(value => value + 1) };
}

function Records({ item, kind, model, records, holderReasons }) {
  const { data, error, reload } = records.read;
  // The frame can reopen after checking a 403 without changing openings.
  // The refused detail still needs a deliberate new read.
  if (isRefusal(error?.status)) return <>
    <AccessProblem error={error} what={KIND[kind].one} />
    <UnstyledButton unstyled onClick={records.retry}>{COMMON.retry}</UnstyledButton>
  </>;
  if (error) return <AccessProblem error={error} what={KIND[kind].one} onRetry={reload} />;
  if (!data) return <p role="status">{ACTIONS.loading}</p>;
  if (data.id !== item.id) return <p role="alert">{ACTIONS.unknown}</p>;
  const Detail = kind === 'permission' ? PermissionRecords : OperationRecords;
  return <Detail data={data} model={model} holderReasons={holderReasons} />;
}

function Disclosure({ item, kind, map }) {
  const { opened, toggle } = map.records;
  const open = opened?.kind === kind && opened.id === item.id;
  return <div className="access-map__records">
    <UnstyledButton unstyled type="button" aria-expanded={open} onClick={() => toggle(open ? null : { kind, id: item.id })}>
      <IconChevronRight aria-hidden size={16} />{ACTIONS.details}
    </UnstyledButton>
    {open && <DisclosureRefusal.Provider value={map.records.refuse}>
      <Records item={item} kind={kind} model={map.model} records={map.records} holderReasons={map.catalog.holderReasons} />
    </DisclosureRefusal.Provider>}
  </div>;
}

function Requirements({ entry, catalog, navigation, primary = false }) {
  if (entry.access !== 'protected' || entry.invalid) return null;
  const checks = primary ? [{ heading: ACTIONS.primary, ids: [entry.action] }] : additionalChecks([entry]);
  return checks.map(({ heading, ids }) => <div key={heading} className="access-map__needed">
    <h4>{heading}</h4>
    {ids.map(id => <Link key={id} to={navigation.permission(id)} data-focus={id}>
      <span>{related(id, catalog)}<code>{id}</code></span>
      <IconArrowRight size={17} aria-hidden />
    </Link>)}
  </div>);
}

function EntryLink({ entry, navigation, sharedPath, ruleId }) {
  const request = httpRequest(entry);
  const variant = variantOf(entry);
  const path = !sharedPath && request?.path;
  const description = [sharedPath, ruleId].filter(Boolean).join(' ');
  const name = request ? ACTIONS.variant(request.method, variant, path, entry.id) : ACTIONS.actionName(entry.operation, entry.id);
  return <Link to={navigation.operation(entry.id)} data-focus={entry.id} aria-label={name}
    aria-current={navigation.selected === entry.id ? 'page' : undefined}
    aria-describedby={description || undefined} title={entry.id}>
    {request ? <>
      <span className="access-map__method">{request.method}</span>
      {variant && <> <b>{variant}</b></>}
      {path && <> <code title={request.address}>{path}</code></>}
    </> : <code>{entry.operation}</code>}
  </Link>;
}

function EntryGroup({ entries, navigation, ruleFor, children }) {
  const pathId = useId();
  const shared = entries.length > 1 && httpRequest(entries[0]);
  return <>
    {shared && <code id={pathId} title={shared.address}>{shared.path}</code>}
    {entries.map(entry => <div key={entry.id} className="access-map__pair">
      <EntryLink entry={entry} navigation={navigation} sharedPath={shared ? pathId : undefined}
        ruleId={ruleFor?.get(entry.id)?.id} />
      {children?.(entry)}
    </div>)}
  </>;
}

function entryRuleKey(entry, result) {
  // Compare the displayed conditions and answer, not the operation ID.
  return JSON.stringify([entry.action, entry.unchecked, entry.alsoNeeds, entry.additionalActionConditions,
    result?.status, result?.reason, result?.missing, result?.limits]);
}

function UseGroup({ entries, navigation, resultFor, checks, map }) {
  const prefix = useId();
  const groups = new Map();
  const ruleFor = new Map();
  for (const entry of entries) {
    const key = entryRuleKey(entry, resultFor(entry));
    if (!groups.has(key)) groups.set(key, { id: prefix + '-' + groups.size, entries: [] });
    const rule = groups.get(key);
    rule.entries.push(entry);
    ruleFor.set(entry.id, rule);
  }
  // Keep method order, even when the same rule applies to non-adjacent links.
  return <div className="access-map__use">
    <EntryGroup entries={entries} navigation={navigation} ruleFor={ruleFor}>{entry => {
      const rule = ruleFor.get(entry.id);
      if (entry !== rule.entries.at(-1)) return null;
      const labels = rule.entries.map(item => [httpRequest(item)?.method, variantOf(item)].filter(Boolean).join(' '));
      return <div id={rule.id}>
        {groups.size > 1 && rule.entries.length > 1 && <b>{labels.join(', ')}</b>}
        {checks(entry)}
      </div>;
    }}</EntryGroup>
    <InlineEntry entries={entries} map={map} navigation={navigation} />
  </div>;
}

function UseList({ entries, navigation, map, heading, secondary }) {
  const { catalog, coverage, selection } = map;
  const principal = ['person', 'screen', 'service'].includes(selection.kind);
  const [all, setAll] = useState(false);
  const grouped = endpoints(entries);
  const selected = grouped.findIndex(group => group.some(entry => entry.id === navigation.selected));
  const shown = all ? grouped : grouped.slice(0, Math.max(8, selected + 1));
  const resultFor = entry => principal ? coverage.operation(entry) : null;
  const checks = entry => <>
    {principal && <div className="access-map__decision">
      <Outcome result={resultFor(entry)} row={permissionFor(entry, catalog)} catalog={catalog} />
    </div>}
    {secondary && entry.additionalActionConditions?.[secondary] && <p>
      {ACTIONS.alsoWhen[entry.additionalActionConditions[secondary]]} {related(secondary, catalog)}
    </p>}
    <Requirements entry={entry} navigation={navigation} catalog={catalog} primary={Boolean(secondary)} />
    {entry.unchecked && <p>{API_PAGE.ownProof}</p>}
  </>;
  return <section>
    <h3>{heading}<span className="access__count">{entries.length}</span></h3>
    {shown.map(variants => <UseGroup key={variants[0].id} entries={variants} navigation={navigation} map={map}
      resultFor={resultFor} checks={checks} />)}
    {!all && grouped.length > shown.length && <UnstyledButton unstyled type="button" onClick={() => setAll(true)}>{ACTIONS.more(entries.length)}</UnstyledButton>}
  </section>;
}

function Uses({ row, map, navigation }) {
  const { catalog } = map;
  const matches = map.filtered.matchingUses;
  const uses = catalog.uses.get(row.id).filter(entry => matches.has(entry));
  const reverse = catalog.alsoNeededFor.get(row.id).filter(entry => matches.has(entry));
  const pages = uses.filter(entry => entry.channel === 'spa');
  return <div>
    {channels.map(channel => {
      const entries = uses.filter(entry => entry.channel === channel);
      return entries.length ? <UseList key={channel} entries={entries} navigation={navigation} map={map} heading={ACTIONS.channel[channel]} /> : null;
    })}
    {pages.length > 0 && <Link className="access-map__pages" to={navigation.pages(row.id)} data-focus={row.id + '/pages'}>
      {ACTIONS.opens(pages.length)}<IconArrowRight size={17} aria-hidden />
    </Link>}
    {reverse.length > 0 && <UseList entries={reverse} navigation={navigation} map={map} heading={HEADING.alsoNeededFor} secondary={row.id} />}
  </div>;
}

function InlineEntry({ entries, map, navigation }) {
  const entry = entries.find(item => item.id === navigation.selected);
  return entry ? <EntryDetail key={entry.id} entry={entry} map={map} navigation={navigation} /> : null;
}

export function EntryDetail({ entry, map, navigation }) {
  const { catalog } = map;
  const row = permissionFor(entry, catalog);
  const http = httpRequest(entry);
  return <article className="access-map__entry">
    <Link to={navigation.list()}>{ACTIONS.back}</Link>
    <h2>{entry.name || row?.label || ACTIONS.channel[entry.channel]}</h2>
    <div className="access-map__entry-title">
      {http && <span className="access-map__method">{http.method}</span>}
      <code>{http?.address ?? entry.operation}</code>
      {variantOf(entry) && <strong>{variantOf(entry)}</strong>}
    </div>
    <code>{entry.id}</code>
    {entry.owner && <p><code>{entry.owner}</code> · <code>{entry.surfaceId}</code> · {API_PAGE.install[entry.installed]}</p>}
    {entry.reason && <p>{entry.reason}</p>}
    {entry.selector && <p><code>{entry.selector.in} · {entry.selector.name} = {entry.selector.value}</code></p>}
    {entry.dispatch && <div>
      <p>{API_PAGE.authority} <code>{entry.dispatch.authority}</code></p>
      {entry.dispatch.reference && <>
        <p>{API_PAGE.input} <code>{entry.dispatch.reference.input}</code></p>
        <p>{API_PAGE.output} <code>{entry.dispatch.reference.output}</code></p>
        <p>{API_PAGE.errors} <code>{entry.dispatch.reference.errors}</code></p>
        {entry.dispatch.reference.source !== entry.dispatch.source && <code>{entry.dispatch.reference.source}</code>}
      </>}
      <p>{entry.dispatch.projectionId ? API_PAGE.projection : API_PAGE.effect} <code>{entry.dispatch.projectionId ?? entry.dispatch.effectTarget}</code></p>
      {entry.dispatch.source && <code>{entry.dispatch.source}</code>}
    </div>}
    <div className="access-map__details">
      <div>
        <ActionRules {...map} row={row} entry={entry} detail />
        {entry.channel === 'spa' && <p>{ACTIONS.pageNote}</p>}
        {row && <RuleDetails row={row} toRole={navigation.role} nameOf={map.nameOf} />}
      </div>
      <div>
        <Requirements entry={entry} catalog={catalog} navigation={navigation} primary />
        <Requirements entry={entry} catalog={catalog} navigation={navigation} />
        {entry.unchecked && <p>{API_PAGE.ownProof}</p>}
        {entry.channel === 'http' && !map.explorer.loading && <ul><ExplorerLink row={entry} catalog={map.explorer.catalog} /></ul>}
      </div>
      <Disclosure item={entry} kind="operation" map={map} />
    </div>
  </article>;
}

function ActionDetail({ row, map, navigation }) {
  return <div className="access-map__details">
    <RuleDetails row={row} toRole={navigation.role} nameOf={map.nameOf} />
    <Uses row={row} map={map} navigation={navigation} />
    <Disclosure item={row} kind="permission" map={map} />
  </div>;
}

function ActionRow({ item, detail, map, navigation, renderMark }) {
  const entry = item.channel ? item : null;
  const row = entry ? permissionFor(entry, map.catalog) : item;
  const open = !entry && detail === item.id;
  const name = entry ? entry.name || entry.operation : titleOf(row);
  const code = entry ? entry.operation : row.id;
  const muted = map.selection.kind === 'role' && row?.roles && !row.roles.some(role => role.id === map.selection.id);
  return <div className="access-map__item" data-open={open} data-muted={Boolean(muted)}>
    {renderMark && !entry && renderMark({ permission: row, state: map.state })}
    <UnstyledButton unstyled type="button" className="access-map__row" data-focus={item.id} aria-expanded={entry ? undefined : open}
      aria-current={entry && navigation.selected === entry.id ? 'page' : undefined}
      onClick={() => navigation.go(entry ? navigation.operation(entry.id) : navigation.permission(open ? '' : item.id))}>
      <span className="access-map__name">
        <IconChevronRight size={16} aria-hidden />
        <span><strong>{name}</strong>{code !== name && <code>{code}</code>}</span>
      </span>
      <ActionRules {...map} row={row} entry={entry} />
    </UnstyledButton>
    {open && <ActionDetail row={row} map={map} navigation={navigation} />}
    {entry && <InlineEntry entries={[entry]} map={map} navigation={navigation} />}
  </div>;
}

function ApiRow({ entries, map, navigation }) {
  return <div className="access-map__api">
    <EntryGroup entries={entries} navigation={navigation}>{entry =>
      <ActionRules {...map} row={permissionFor(entry, map.catalog)} entry={entry} />
    }</EntryGroup>
    <InlineEntry entries={entries} map={map} navigation={navigation} />
  </div>;
}

// The permission tree is sorted by ID. Keep the phone tasks together and
// lead with mapping, then show the household tasks in the same section.
const nfcOrder = ['nfc.tags.map', 'nfc.tags.read', 'nfc.tags.remove', 'nfc.taps.submit',
  'nfc.household.map', 'nfc.household.remove', 'nfc.household.read'];
function sectionsOf(rows) {
  const sections = new Map();
  for (const item of rows) {
    const id = item.area || item.serviceId;
    if (!sections.has(id)) sections.set(id, []);
    sections.get(id).push(item);
  }
  const nfc = sections.get('nfc');
  if (nfc) {
    const position = item => nfcOrder.includes(item.id) ? nfcOrder.indexOf(item.id) : nfcOrder.length;
    nfc.sort((left, right) => position(left) - position(right));
  }
  return [...sections].sort(([a], [b]) => {
    const weight = id => id === 'nfc' ? 0 : id === 'iam' ? 1 : 2;
    return weight(a) - weight(b) || a.localeCompare(b);
  });
}

export function ActionRows({ group, rows, detail, map, navigation, renderMark }) {
  const actions = rows.filter(row => !row.channel);
  const pages = rows.filter(row => row.channel === 'spa');
  const apis = rows.filter(row => row.channel && row.channel !== 'spa');
  const sections = [...sectionsOf(actions), ...sectionsOf(pages), ...sectionsOf(apis)];
  const other = map.state.mode === 'all' && apis.length;
  return <section className="access-map__rows" aria-label={group.label}>
    <div className="access-map__columns"><span>{ACTIONS.action}</span><span>{ACTIONS.rules}</span></div>
    {sections.map(([id, items]) => <section key={id + '/' + (items[0].channel ?? 'permission')}>
      {other && items[0].channel && items[0].channel !== 'spa'
        ? <h3 className="access-map__section">{id}<span>{ACTIONS.otherApis(items.length)}</span></h3>
        : <h3 className="access-map__section">{ACTIONS.section[id] ?? capital(id.replaceAll('-', ' '))}
          <span>{items[0].channel === 'spa' ? ACTIONS.pageCount(items.length)
            : items[0].channel ? ACTIONS.apiCount(items.length) : ACTIONS.actionCount(items.length)}</span>
        </h3>}
      {endpoints(items).map(entries => entries[0].channel === 'http' && httpRequest(entries[0])
        ? <ApiRow key={entries[0].id} entries={entries} map={map} navigation={navigation} />
        : <ActionRow key={entries[0].id} item={entries[0]} detail={detail} map={map} navigation={navigation} renderMark={renderMark} />)}
    </section>)}
  </section>;
}
