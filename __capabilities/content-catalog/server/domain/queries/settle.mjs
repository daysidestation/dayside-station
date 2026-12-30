/**
 * What a query shows or plays for one person at one moment, out of what `gather` read.
 *
 *   settle(gathered, moment, person) -> Result
 *
 *   Gathered { query, parts: Part[], until? }
 *   Part     { entry, nodes, failed, missing, asked?, dependsOn?, until?, ordered?, gathered? }
 *            asked: the ids its line names, in order; dependsOn: facts its source goes by itself;
 *            gathered: of a query or group in it
 *   person   { id?, may?(title) -> true | false | null, facts?(ask) -> Fact }  null: nobody could say in time
 *   Ask      { fact, subject, by: person | household }     Fact { known, at?, count?, done?, failed? }
 *   Result   { query, nodes, ordered, audio?, failed, missing, pending, because, until?, dependsOn }
 *
 * Pure. The query chooses among its entries; each entry filters, orders and cuts its own
 * titles. It is not told who asks, so an answer for a player and one for a shelf are the
 * same. `failed`, `missing` and `facts` name titles a person may not see: they stay on
 * the server. `pending`: something of it could not be read or checked in time, so it may lack what
 * should be there; it is then never "empty". `until` is when the answer may change, a Date.
 *
 * @module content-catalog/domain/queries/settle
 */
import { localDay } from '#shared/calendar/seasonCalendar.mjs';
import { dateOfDay, dayStart, periodOf } from '#shared/calendar/periods.mjs';
import { ItemSelectionService } from '../services/ItemSelectionService.mjs';
import { REGISTERS } from './registers.mjs';
import { flat, groupNode, isCard, isGroup, titlesIn, withTitles } from './nodes.mjs';

const UNKNOWN = Object.freeze({ known: false });
const keyOf = ({ fact, subject, by }) => JSON.stringify([fact, subject ?? null, by]);
const soonest = (dates) => dates.filter(Boolean).reduce((a, b) => (!a || b < a ? b : a), undefined);
const knows = (register, word) => register.knows?.(word) ?? true;

/** Facts to look up by what was asked. Nothing said of it: not known, which is no "never". */
export function factsBook(entries = []) {
  const book = new Map(entries.map(([ask, fact]) => [keyOf(ask), fact]));
  return (ask) => book.get(keyOf(ask)) ?? UNKNOWN;
}

/** All that settling needs to know, each thing once, so it can be read together before. */
export function asksOf(gathered, registers = REGISTERS) {
  const asks = new Map();
  const add = (ask) => asks.set(keyOf(ask), ask);
  const walk = ({ parts }) => {
    for (const { entry, nodes, asked, gathered: inner } of parts) {
      for (const condition of entry.when ?? []) if (knows(registers.conditions, condition)) registers.conditions.needs(condition).forEach(add);
      if (inner) walk(inner);
      const wanted = entry.rule ? registers.titles.needs(entry.rule) : [];
      if (!wanted.length) continue;
      const titles = inner ? inner.parts.flatMap(idsOfPart) : idsOfPart({ nodes, asked });
      // `title` stands for each title the rule is for.
      for (const ask of wanted) (ask.subject === 'title' ? titles.map((id) => ({ ...ask, subject: id })) : [ask]).forEach(add);
    }
  };
  walk(gathered);
  return [...asks.values()];
}
// An id its source does not have may be filled in from another row (`joined`), so it counts.
const idsOfPart = ({ nodes, asked = [], gathered }) => (gathered ? gathered.parts.flatMap(idsOfPart) : [...titlesIn(nodes).map(({ id }) => id), ...asked]);

const sourcesRestOn = ({ parts }) => parts.flatMap(({ dependsOn = [], gathered }) => [...dependsOn, ...(gathered ? sourcesRestOn(gathered) : [])]);

/** The facts of a person, that remember whether one asked for could not be read. */
function watchedFacts(facts) {
  const seen = { failed: false };
  return { seen, facts: (ask) => { const fact = facts(ask); if (fact.failed) seen.failed = true; return fact; } };
}

/**
 * Whether an entry stands today: `{holds, because, until, pending}`. `pending`: a fact it goes by
 * could not be read, and no other condition says no by itself.
 */
function conditionsOf(entry, { moment, person, registers }) {
  const because = [];
  const untils = [];
  let holds = true;
  let refused = false;
  let unsure = false;
  for (const condition of entry.when ?? []) {
    const { seen, facts } = watchedFacts(person.facts);
    let said = { holds: false };
    // One nobody knows, or whose words cannot be used, does not hold.
    try { if (knows(registers.conditions, condition)) said = registers.conditions.holds(condition, moment, facts); } catch { /* does not hold */ }
    untils.push(said.until);
    if (said.holds) because.push({ entry: entry.id, type: condition.type, ...(said.until && { until: said.until }) });
    else holds = false;
    if (seen.failed) unsure = true;
    else if (!said.holds) refused = true;
  }
  return { holds, because, until: soonest(untils), pending: unsure && !refused };
}

/** The parts a query answers with: of the entries that stand, or of the one it chooses. */
function partsChosen({ query, parts }, given) {
  if (query.choose !== 'first') return parts.filter(({ entry }) => conditionsOf(entry, given).holds);
  const { chosen } = firstOf(parts.map((part) => settleEntry(part, query, given)).filter(({ holds }) => holds));
  return parts.filter(({ entry }) => chosen.some((one) => one.entry === entry));
}
const rowsOf = (parts, given) => parts.flatMap((part) => (part.gathered ? rowsOf(partsChosen(part.gathered, given), given) : titlesIn(part.nodes)));

/**
 * One title out of its rows, before rules: each row of it gets the words (title,
 * parent title, picture) of the first that has a list's own, and an id that only another row
 * knows is filled in from that row. `rows` are only those the person may see: a refused one lends
 * nothing. Facts stay each row's own, so a limit asks what it asked.
 */
function joinRows(parts, rows) {
  const known = new Map();
  for (const row of rows) if (!known.has(row.id) || (row.own && !known.get(row.id).own)) known.set(row.id, row);
  const worded = (nodes) => nodes.map((node) => {
    if (isGroup(node)) return { ...node, nodes: worded(node.nodes) };
    const row = isCard(node) ? null : known.get(node.id);
    if (!row?.own || row === node) return node;
    return { ...node, title: row.title, parentTitle: row.parentTitle, art: row.art, own: true };
  });
  return parts.map((part) => {
    if (part.gathered) return { ...part, gathered: { ...part.gathered, parts: joinRows(part.gathered.parts, rows) } };
    const held = new Map(titlesIn(part.nodes).map((node) => [node.id, node]));
    const filled = new Set((part.asked ?? []).filter((id) => !held.has(id) && known.has(id)));
    if (!filled.size) return { ...part, nodes: worded(part.nodes) };
    return {
      ...part,
      nodes: worded(part.asked.flatMap((id) => held.get(id) ?? known.get(id) ?? [])),
      missing: part.missing.filter((id) => !filled.has(id)),
    };
  });
}

/** The parts with their rows joined. A query that shows one entry alone joins within each. */
function joined({ query, parts }, given) {
  const alone = query.choose === 'first' ? parts.map((part) => [part]) : [parts];
  const maySee = (row) => given.person.may(row) === true;
  return alone.flatMap((some) => joinRows(some, rowsOf(partsChosen({ query: { ...query, choose: 'all' }, parts: some }, given), given).filter(maySee)));
}

/** The first of each title, over groups and all. A group that loses its last title goes with its cards. */
function once(nodes, seen = new Set()) {
  return nodes.flatMap((node) => {
    if (!isGroup(node)) {
      if (isCard(node)) return [node];
      if (seen.has(node.id)) return [];
      seen.add(node.id);
      return [node];
    }
    const held = once(node.nodes, seen);
    return titlesIn(node.nodes).length && !titlesIn(held).length ? [] : [{ ...node, nodes: held }];
  });
}

/** The titles of one entry after its limits and its rule. */
function ruled(nodes, entry, query, { moment, person, registers }) {
  let pending = false;
  const may = (title) => {
    const said = person.may(title);
    if (said !== true && said !== false) pending = true;
    return said === true;
  };
  let held = withTitles(nodes, may);
  const { keep = [], order, per, take } = entry.rule ?? {};
  if (!entry.rule) return { nodes: held, pending };

  const today = localDay(moment.now, moment.timeZone).num;
  const period = periodOf(per, today);
  const { seen, facts } = watchedFacts(person.facts);
  const context = {
    now: moment.now,
    seed: `${query.id}|${period ? dateOfDay(period.first) : moment.now.toISOString()}`,
    factOf: (fact, title, by) => facts({ fact, subject: title.id, by }),
  };
  for (const filter of keep) {
    const stays = knows(registers.titles, { filter }) ? new Set(registers.titles.keep(titlesIn(held), filter, context)) : new Set();
    held = withTitles(held, (title) => stays.has(title));
  }
  if (order && knows(registers.titles, { order })) {
    const all = flat(held);
    const cards = (role) => all.filter((node) => isCard(node) && node.role === role);
    // What a divider stood between is no longer side by side.
    held = [...cards('opening'), ...registers.titles.order(titlesIn(held), order, context), ...cards('closing')];
  }
  if (Number.isInteger(take)) {
    const stays = new Set(titlesIn(held).slice(0, take));
    held = withTitles(held, (title) => stays.has(title));
  }
  const byChance = !period && order && knows(registers.titles, { order }) && registers.titles.drawsByChance?.(order);
  return {
    nodes: held,
    pending: pending || seen.failed,
    // Drawn for this one ask: another for the next, so nobody may keep it.
    until: byChance ? moment.now : period && dayStart(period.next, moment.timeZone),
  };
}

function settleEntry(part, query, given) {
  const { entry } = part;
  const stands = conditionsOf(entry, given);
  const none = { entry, holds: false, nodes: [], failed: [], missing: [], pending: false, because: [], untils: [stands.until], ordered: false };
  // Nobody could say whether it stands: it counts as one that is not ready, not as one that does not.
  if (!stands.holds) return stands.pending ? { ...none, holds: true, pending: true } : none;
  const inner = part.gathered ? settleQuery(part.gathered, given) : null;
  const { nodes, pending, until } = ruled(inner?.nodes ?? part.nodes, entry, query, given);
  const audio = entry.audio ?? inner?.audio;
  const grouped = () => {
    const gone = !nodes.length || (entry.kind === 'group' && !titlesIn(nodes).length);
    return gone ? [] : [groupNode({ id: entry.id, nodes, audio, cover: inner.query.cover })];
  };
  return {
    entry,
    holds: true,
    nodes: inner ? grouped() : nodes,
    audio,
    failed: [...part.failed, ...(inner?.failed ?? [])],
    missing: [...part.missing, ...(inner?.missing ?? [])],
    pending: pending || stands.pending || Boolean(inner?.pending),
    because: [...stands.because, ...(inner?.because ?? [])],
    untils: [stands.until, until, part.until, inner?.until],
    ordered: Boolean(inner?.ordered),
  };
}

/** Of the entries that stand, the first by priority that has something, and those looked at on the way. */
function firstOf(settled) {
  const looked = [];
  for (const one of ItemSelectionService.applySort(settled.map((held) => ({ priority: held.entry.priority, held })), 'priority')) {
    looked.push(one.held);
    if (one.held.nodes.length) return { chosen: [one.held], looked };
    // Its titles may be there: passing over it would show what should not show yet.
    if (one.held.pending || one.held.failed.some(({ reason }) => reason !== 'unsupported')) return { chosen: [], looked };
  }
  return { chosen: [], looked };
}

function settleQuery({ query, parts: read, until }, given) {
  const parts = query.once ? joined({ query, parts: read }, given) : read;
  const settled = parts.map((part) => settleEntry(part, query, given));
  const standing = settled.filter(({ holds }) => holds);
  const { chosen, looked } = query.choose === 'first' ? firstOf(standing) : { chosen: standing, looked: standing };
  const nodes = chosen.flatMap((held) => held.nodes);
  const audio = chosen.map((held) => held.audio).find(Boolean) ?? query.audio;
  const ends = soonest([until, ...settled.flatMap(({ untils }) => untils)]);
  return {
    query: { id: query.id, title: query.title, ...(query.cover != null && { cover: query.cover }) },
    nodes: query.once ? once(nodes) : nodes,
    ordered: parts.some(({ ordered }) => ordered === true) || chosen.some(({ ordered }) => ordered),
    ...(audio && { audio }),
    failed: looked.flatMap(({ failed }) => failed),
    missing: [...new Set(looked.flatMap(({ missing }) => missing))],
    pending: looked.some(({ pending }) => pending),
    because: chosen.flatMap(({ because }) => because),
    ...(ends && { until: ends }),
  };
}

/**
 * @param {Object} gathered - what `gather` read of a query, for the household
 * @param {{now: Date, timeZone: string, household?: string}} moment
 * @param {Object} [person] - whom it is for; none given: no limits, and nothing known of them
 * @param {{conditions: Object, titles: Object}} [registers]
 */
export function settle(gathered, moment, person, registers = REGISTERS) {
  const { may = () => true, facts = factsBook() } = person ?? {};
  return {
    ...settleQuery(gathered, { moment, person: { may, facts }, registers }),
    dependsOn: [...new Set([...asksOf(gathered, registers).map(({ fact }) => fact), ...sourcesRestOn(gathered)])].sort(),
  };
}
