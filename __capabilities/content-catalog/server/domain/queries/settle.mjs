/**
 * What a query shows or plays for one person at one moment, out of what `gather` read.
 *
 *   settle(gathered, moment, person) -> Result
 *
 *   Gathered { query, parts: Part[], until? }
 *   Part     { entry, nodes, failed, missing, until?, ordered?, gathered? }   gathered: of a query or group in it
 *   person   { id?, may?(title) -> true | false | null, facts?(ask) -> Fact }  null: nobody could say in time
 *   Ask      { fact, subject, by: person | household }     Fact { known, at?, count?, done? }
 *   Result   { query, nodes, ordered, audio?, failed, missing, pending, because, until?, dependsOn }
 *
 * Pure. The query chooses among its entries; each entry filters, orders and cuts its own
 * titles. It is not told who asks, so an answer for a player and one for a shelf are the
 * same. `failed`, `missing` and `facts` name titles a person may not see: they stay on
 * the server. `until` is when the answer may change, a Date.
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
    for (const { entry, nodes, gathered: inner } of parts) {
      for (const condition of entry.when ?? []) if (knows(registers.conditions, condition)) registers.conditions.needs(condition).forEach(add);
      if (inner) walk(inner);
      const wanted = entry.rule ? registers.titles.needs(entry.rule) : [];
      if (!wanted.length) continue;
      const titles = inner ? inner.parts.flatMap(titlesOfPart) : titlesIn(nodes);
      // `title` stands for each title the rule is for.
      for (const ask of wanted) (ask.subject === 'title' ? titles.map(({ id }) => ({ ...ask, subject: id })) : [ask]).forEach(add);
    }
  };
  walk(gathered);
  return [...asks.values()];
}
const titlesOfPart = ({ nodes, gathered }) => (gathered ? gathered.parts.flatMap(titlesOfPart) : titlesIn(nodes));

/** Whether an entry stands today: `{holds, because, until}`. */
function conditionsOf(entry, { moment, person, registers }) {
  const because = [];
  const untils = [];
  let holds = true;
  for (const condition of entry.when ?? []) {
    let said = { holds: false };
    // One nobody knows, or whose words cannot be used, does not hold.
    try { if (knows(registers.conditions, condition)) said = registers.conditions.holds(condition, moment, person.facts); } catch { /* does not hold */ }
    untils.push(said.until);
    if (said.holds) because.push({ entry: entry.id, type: condition.type, ...(said.until && { until: said.until }) });
    else holds = false;
  }
  return { holds, because, until: soonest(untils) };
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
  const context = {
    now: moment.now,
    seed: `${query.id}|${period ? dateOfDay(period.first) : moment.now.toISOString()}`,
    factOf: (fact, title, by) => person.facts({ fact, subject: title.id, by }),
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
  return { nodes: held, pending, until: period && dayStart(period.next, moment.timeZone) };
}

function settleEntry(part, query, given) {
  const { entry } = part;
  const stands = conditionsOf(entry, given);
  const none = { entry, holds: false, nodes: [], failed: [], missing: [], pending: false, because: [], untils: [stands.until], ordered: false };
  if (!stands.holds) return none;
  const inner = part.gathered ? settleQuery(part.gathered, given) : null;
  const { nodes, pending, until } = ruled(inner?.nodes ?? part.nodes, entry, query, given);
  const audio = entry.audio ?? inner?.audio;
  const grouped = () => {
    const gone = !nodes.length || (entry.kind === 'group' && !titlesIn(nodes).length);
    return gone ? [] : [groupNode({ id: entry.id, nodes, audio })];
  };
  return {
    entry,
    holds: true,
    nodes: inner ? grouped() : nodes,
    audio,
    failed: [...part.failed, ...(inner?.failed ?? [])],
    missing: [...part.missing, ...(inner?.missing ?? [])],
    pending: pending || Boolean(inner?.pending),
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

function settleQuery({ query, parts, until }, given) {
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
    dependsOn: [...new Set(asksOf(gathered, registers).map(({ fact }) => fact))].sort(),
  };
}
