import { createElement, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ACCESS_API } from './accessLinks.js';
import { isRefusal } from './accessLock.js';
import { useAccessShell, useRefusedRead } from './accessShell.js';
import { buildActionCatalog, projectCoverage } from './actionCatalog.js';
import { treePath } from './treeReads.js';
import { useAccessModel, useAccessRead } from './useAccessModel.js';
import { ACTIONS, LOG_NAME, capital } from './words.js';

const CHANNELS = ['spa', 'ws', 'cli', 'job'];
const MAX_ROWS = 1000;
const named = value => typeof value === 'string' && value.trim() && value.length <= 512;
const distinct = rows => Array.isArray(rows) && rows.every(row => named(row?.id))
  && new Set(rows.map(row => row.id)).size === rows.length;
const total = (rows, field) => rows.reduce((sum, row) => sum + row[field], 0);

function addPages(parts, channel, count, group, service) {
  // Other channels already have a first page from the fixed readers.
  for (let start = channel === 'http' ? 0 : MAX_ROWS; start < count; start += MAX_ROWS) {
    parts.push({ channel, group, service, count, start,
      path: treePath({ channel, rows: 1, group, service, offset: start || undefined }) });
  }
}

function partitions(outline, batches, model) {
  const expected = model.counts?.apis + model.counts?.views + model.invalid;
  const counts = [outline.total, ...batches.map(batch => batch.total)];
  if (!counts.every(value => Number.isSafeInteger(value) && value >= 0)
    || counts.reduce((sum, n) => sum + n, 0) !== expected) return null;
  if (!distinct(outline.groups) || total(outline.groups, 'operations') !== outline.total) return null;
  const parts = [];
  for (const group of outline.groups) {
    if (!Number.isSafeInteger(group.operations) || group.operations < 0 || !distinct(group.services)
      || group.services.some(service => !Number.isSafeInteger(service.operations) || service.operations < 0) || total(group.services, 'operations') !== group.operations) return null;
    if (group.operations <= MAX_ROWS) addPages(parts, 'http', group.operations, group.id);
    else for (const service of group.services) addPages(parts, 'http', service.operations, group.id, service.id);
  }
  batches.forEach((data, i) => addPages(parts, CHANNELS[i], data.total));
  return parts;
}

function validRows(data, channel, part) {
  return distinct(data?.items) && data.items.length === Math.min(MAX_ROWS, data.total - (part?.start ?? 0))
    && (!part || part.count === data.total)
    && data.items.every(row => row.channel === channel && named(row.group) && named(row.area)
      && (!part?.group || (part.group === row.group && (!part.service || row.area === part.service))));
}

function withPageName(row) {
  if (row.channel !== 'spa' || row.name || row.label) return row;
  const address = row.operation;
  const readable = word => capital(word.replaceAll('-', ' ').replaceAll('_', ' '));
  const bits = address.split('/').filter(Boolean);
  const last = bits.filter(part => !part.startsWith(':') && part !== '*').at(-1);
  const name = ACTIONS.pageNames[address] ?? (address.startsWith('screen-app:') ? ACTIONS.onScreen(readable(address.slice(11)))
    : last ? ACTIONS.pageName(readable(last), bits.at(-1)) : address);
  return { ...row, name };
}

// An incomplete secondary link can turn a missing permission into a positive
// answer. Check both halves of the catalog before using any coverage result.
function completeRequirements(permissions, operations) {
  const counts = new Map(permissions.map(row => [row.id, { extra: 0, conditional: 0 }]));
  for (const row of operations) {
    const { alsoNeeds = [], additionalActionConditions: conditions } = row;
    if (!Array.isArray(alsoNeeds) || new Set(alsoNeeds).size !== alsoNeeds.length) return false;
    if (!alsoNeeds.length && conditions === undefined) continue;
    const count = counts.get(row.action);
    if (!count || row.access !== 'protected' || row.invalid
      || alsoNeeds.some(id => id === row.action || !counts.has(id))) return false;
    if (conditions === undefined) {
      count.extra += 1;
      continue;
    }
    if (!conditions || typeof conditions !== 'object' || Array.isArray(conditions)) return false;
    const checks = Object.entries(conditions);
    if (!checks.length || checks.some(([id, condition]) => !alsoNeeds.includes(id)
      || typeof condition !== 'string' || !Object.hasOwn(ACTIONS.alsoWhen, condition))) return false;
    count.conditional += 1;
    if (alsoNeeds.length > checks.length) count.extra += 1;
  }
  return permissions.every(row => {
    const count = counts.get(row.id);
    return (row.extra === undefined || row.extra === count.extra)
      && (row.conditionalExtra === undefined ? count.conditional === 0 : row.conditionalExtra === count.conditional);
  });
}

function join(model, tree, outline, batches, parts) {
  const rows = tree.permissions;
  if (!distinct(rows) || !distinct(tree.groups) || rows.length !== model.counts?.permissions
    || total(tree.groups, 'permissions') !== rows.length
    || tree.groups.some(group => rows.filter(row => row.group === group.id).length !== group.permissions)) return null;
  if (!parts || !batches.every((data, i) => validRows(data, CHANNELS[i]))) return null;
  if (!parts.every(part => validRows(part.data, part.channel, part))) return null;
  const operations = ['http', ...CHANNELS].flatMap((channel, index) => [
    ...(batches[index - 1]?.items ?? []),
    ...parts.filter(part => part.channel === channel).flatMap(part => part.data.items),
  ]);
  const valid = operations.filter(row => !row.invalid);
  const pages = valid.filter(row => row.channel === 'spa').length;
  if (!distinct(operations) || pages !== model.counts.views || valid.length - pages !== model.counts.apis
    || operations.length - valid.length !== model.invalid) return null;
  if (!completeRequirements(rows, operations)) return null;
  const groups = new Map([...tree.groups, ...outline.groups].map(group => [group.id, group]));
  for (const row of operations) {
    if (!groups.has(row.group)) groups.set(row.group, { id: row.group });
  }
  const catalog = buildActionCatalog({ groups: [...groups.values()], permissions: rows, operations: operations.map(withPageName) });
  return { ...catalog, holderReasons: tree.reasons };
}

function coveragePath({ kind, id, target, invalidTarget }) {
  if (!['person', 'screen', 'service'].includes(kind) || !named(id) || invalidTarget) return null;
  const path = [ACCESS_API, 'coverage', kind, encodeURIComponent(id)].join('/');
  if (target == null) return path;
  if (!named(target.type) || !named(target.id)) return null;
  const query = new URLSearchParams({ targetType: target.type, targetId: target.id });
  return path + '?' + query;
}

function completeAnswer(answer, catalog, selection, revision) {
  if (!answer || !catalog || !distinct(answer.permissions) || answer.permissions.length !== catalog.permissions.length
    || !answer.permissions.every(row => catalog.byPermission.has(row.id))) return null;
  const coverage = projectCoverage(answer, selection, revision);
  if (answer.permissions.some(row => coverage.permission(row.id) !== row)) return null;
  return answer;
}

// A failed review returns a full roster of unknowns. A missing screen area
// list can leave other independently verified results intact. Both need a
// retry, unlike a normal account or pairing state.
function failedReview(answer) {
  return Boolean(answer?.reason && !['no_account', 'not_paired'].includes(answer.reason));
}

// One mounted reader per partition. Its answer belongs to this outline and
// visit. No hook runs in a loop and no group click asks for another batch.
export function Partition({ part, generation, paused, receive }) {
  const { data, error, loading } = useAccessRead(part.path, LOG_NAME.list, {
    generation, paused, follows: false, reopens: false,
  });
  useLayoutEffect(() => {
    receive(current => new Map(current).set(part.path, { generation, data, error, loading }));
  }, [part.path, receive, generation, data, error, loading]);
  return null;
}

const usable = read => read.loading || read.error ? null : read.data;
const revisionOf = model => model?.policyRevision;
const hasRevision = model => revisionOf(model) === null || (Number.isSafeInteger(revisionOf(model)) && revisionOf(model) >= 0);

/** The caller renders readers beside the map. They have no visible output. */
export function useActionCatalog(selection = {}) {
  const { lock, saves, openings, summary: shared } = useAccessShell();
  const blocked = Boolean(lock?.kept || lock?.handover);
  const summary = useAccessModel(!blocked);
  useRefusedRead(shared ? null : summary.error);
  const model = usable(summary);
  const [attempt, setAttempt] = useState(0);
  const [drift, setDrift] = useState({});
  const [received, receive] = useState(new Map());
  const round = [saves, openings, attempt].join('/');
  const batchKey = [openings, attempt].join('/');
  const treeKey = [round, drift.tree === round].join('/');
  const options = { paused: blocked, reopens: false, follows: false };
  const treeRead = useAccessRead(ACCESS_API + '/permission-tree', LOG_NAME.permissions, { ...options, generation: treeKey });
  const tree = usable(treeRead);
  const batch = { ...options, generation: batchKey };
  const outlineRead = useAccessRead(treePath({ channel: 'http' }), LOG_NAME.list, batch);
  const spa = useAccessRead(treePath({ channel: 'spa', rows: 1 }), LOG_NAME.list, batch);
  const ws = useAccessRead(treePath({ channel: 'ws', rows: 1 }), LOG_NAME.list, batch);
  const cli = useAccessRead(treePath({ channel: 'cli', rows: 1 }), LOG_NAME.list, batch);
  const job = useAccessRead(treePath({ channel: 'job', rows: 1 }), LOG_NAME.list, batch);
  const outline = usable(outlineRead);
  const batches = useMemo(() => [spa.data, ws.data, cli.data, job.data], [spa.data, ws.data, cli.data, job.data]);
  const parts = useMemo(() => outline && summary.data && batches.every(Boolean) ? partitions(outline, batches, summary.data) : null,
    [outline, batches, summary.data]);
  const readers = parts?.map(part => createElement(Partition, {
    key: part.path, part, generation: batchKey, paused: blocked, receive,
  }));
  const partitionReads = parts?.map(part => received.get(part.path)).filter(read => read?.generation === batchKey) ?? [];
  const reads = [summary, treeRead, outlineRead, spa, ws, cli, job, ...partitionReads];
  const loading = reads.some(read => read.loading) || Boolean(parts && parts.length !== partitionReads.length);
  const current = hasRevision(model) && hasRevision(tree) && revisionOf(model) === revisionOf(tree);
  const catalog = useMemo(() => {
    if (loading || blocked || !current || !outline || !parts || !usable(spa) || !usable(ws) || !usable(cli) || !usable(job)) return null;
    const pages = parts.map(part => ({ ...part, data: received.get(part.path)?.data }));
    return join(model, tree, outline, batches, pages);
  }, [loading, blocked, current, model, tree, outline, parts, received, batches]);
  const principal = ['person', 'screen', 'service'].includes(selection.kind);
  const path = coveragePath(selection);
  const revision = revisionOf(tree);
  const scope = JSON.stringify([round, path]);
  const canAsk = current || (summary.loading && tree && revisionOf(summary.data) === revision);
  const ask = useAccessRead(canAsk && path && revision !== null ? path : null, LOG_NAME.list, {
    ...options, generation: JSON.stringify([scope, drift.coverage === scope]),
  });
  const raw = usable(ask);
  const treeDrift = hasRevision(model) && hasRevision(tree) && !current;
  const coverageDrift = current && raw && hasRevision(raw) && revisionOf(raw) !== revision;
  const rereadTree = treeDrift && drift.tree !== round;
  const rereadCoverage = coverageDrift && drift.coverage !== scope;
  useEffect(() => {
    if (blocked || (!rereadTree && !rereadCoverage)) return;
    setDrift(previous => ({ ...previous, ...(rereadTree ? { tree: round } : { coverage: scope }) }));
    summary.reload();
  }, [blocked, rereadTree, rereadCoverage, round, scope, summary.reload]);

  const refused = [...reads, ask].some(read => isRefusal(read.error?.status));
  const verified = !blocked && !refused && completeAnswer(raw, catalog, selection, revision);
  const failed = failedReview(verified);
  const partialScreen = selection.kind === 'screen' && ['pairings_unavailable', 'pairing_records_unreadable', 'pairing_unavailable'].includes(verified?.reason);
  const answer = failed && !partialScreen ? null : verified;
  const coverage = projectCoverage(answer, selection, revision);
  const pending = Boolean(loading || ask.loading || rereadTree || rereadCoverage);
  const incomplete = !blocked && !pending && (!catalog || (principal && (!answer || failed)));
  const retry = () => {
    if (blocked) return;
    setAttempt(value => value + 1);
    summary.reload();
  };
  return { catalog: refused ? null : catalog, catalogAttempt: attempt, unavailable: reads.some(read => read.error), model, coverage, answer, readers, retry, pending, incomplete, blocked };
}
