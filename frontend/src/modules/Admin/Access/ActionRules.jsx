import React, { useContext } from 'react';
import { Link } from 'react-router-dom';
import { IconCircleCheck, IconCircleMinus, IconHelpCircle, IconQuestionMark } from '@tabler/icons-react';
import { ACTIONS, HEADING, PERMISSION_PAGE, ROLE_EDIT, TREE, andList, capital, counted, orList, quoted } from './words.js';
import { reasonText } from './useAccessModel.js';
import { RoleOutline, roleSources, Sources } from './GivenTree.jsx';

const marks = { covered: IconCircleCheck, not_covered: IconCircleMinus, depends: IconHelpCircle, unknown: IconQuestionMark };
const rank = ['owner', 'admin', 'member'];
const weight = id => rank.includes(id) ? rank.indexOf(id) : rank.length;
export const roleOrder = (a, b) => weight(a.id) - weight(b.id) || a.id.localeCompare(b.id);
export const titleOf = row => row.label || row.name || row.id;
const phone = row => row?.serviceId === 'nfc' || row?.serviceId === 'otp';
const caller = (kind, row) => kind === 'device' ? (phone(row) ? ACTIONS.phone : ACTIONS.equipment) : ACTIONS[kind] ?? kind;
const proof = (key, row) => key === 'device' && phone(row) ? ACTIONS.phoneProof : ACTIONS.proofs[key] ?? key;
const join = parts => parts.filter(Boolean).join(' · ');

function requirements(row) {
  const { callerKinds, proof: proofs, relationship, authority, surfaces } = row.conditions ?? {};
  const who = callerKinds?.length && capital(orList(callerKinds.map(kind => caller(kind, row))));
  const ordinarySignIn = callerKinds?.length === 1 && callerKinds[0] === 'account'
    && proofs?.length === 1 && proofs[0] === 'session';
  const evidence = !ordinarySignIn && proofs?.length && ACTIONS.proof + ' ' + orList(proofs.map(key => proof(key, row)));
  const way = surfaces?.length && ACTIONS.by + ' ' + orList(surfaces.map(key => ACTIONS.surfaces[key] ?? key));
  const relation = relationship === 'subject' ? ACTIONS.subject
    : relationship === 'device-owner' ? (phone(row) ? ACTIONS.phoneOwner : ACTIONS.relationship) : null;
  const authorityLine = authority === 'owner' ? ACTIONS.owner : authority === 'admin' ? ACTIONS.admin : null;
  return { who, evidence, way, relation, authorityLine };
}

function settings(row) {
  if (!row.exceptions) return ACTIONS.personalUnknown;
  return join(Object.entries(row.exceptions).map(([kind, count]) => count && counted(count, ACTIONS.settings[kind])));
}

const label = (catalog, id) => catalog.byPermission.get(id)?.label || id;

export function additionalChecks(uses) {
  const groups = new Map();
  for (const use of uses) {
    for (const id of use.alsoNeeds ?? []) {
      const heading = ACTIONS.alsoWhen[use.additionalActionConditions?.[id]] ?? ACTIONS.also;
      if (!groups.has(heading)) groups.set(heading, new Set());
      groups.get(heading).add(id);
    }
  }
  return [...groups].map(([heading, ids]) => {
    const some = heading === ACTIONS.also && [...ids].some(id =>
      uses.some(use => !use.alsoNeeds?.includes(id) || use.additionalActionConditions?.[id]));
    return { heading: some ? ACTIONS.someAlso : heading, ids: [...ids] };
  });
}

function extras(row, entry, catalog) {
  const uses = entry ? [entry] : catalog.uses.get(row.id) ?? [];
  return join(additionalChecks(uses).map(({ heading, ids }) =>
    heading + ' ' + andList(ids.map(id => quoted(label(catalog, id))))));
}

function limitText(limit, row) {
  if (limit.kind === 'target') {
    const names = (limit.only ?? limit.except ?? []).map(item => join([item.label || item.id, item.verified === false && ACTIONS.verifyUnknown]));
    return names.length ? [limit.except ? ACTIONS.except : ACTIONS.only, andList(names)].join(' ') : ACTIONS.moreCheck;
  }
  if (limit.kind === 'owner') return limit.of === 'own' ? ACTIONS.own : ACTIONS.others;
  if (limit.kind === 'proof') return [ACTIONS.proof, orList((limit.anyOf ?? []).map(key => proof(key, row)))].join(' ');
  if (limit.kind === 'operations') return ACTIONS.limitedCalls(TREE.some(limit.reached, limit.of));
  if (limit.kind === 'call') return limit.entry || ACTIONS.moreCheck;
  return limit.checks?.length ? orList(limit.checks) : ACTIONS.moreCheck;
}

function outcomeNote(answer, row, catalog) {
  if (answer.reason) return ACTIONS.policyReason[answer.reason] ?? capital(reasonText(answer.reason));
  if (answer.missing?.length) return ACTIONS.missingAction + ' ' + andList(answer.missing.map(id => quoted(label(catalog, id))));
  return join((answer.limits ?? []).map(limit => limitText(limit, row)));
}

export function Outcome({ result, row, catalog }) {
  const Mark = marks[result.status];
  return <>
    <span className="access-map__outcome" data-status={result.status}>
      <Mark size={16} stroke={1.8} aria-hidden />{ACTIONS.statuses[result.status]}
    </span>
    <span className="access-map__note">{outcomeNote(result, row, catalog)}</span>
  </>;
}

export function ActionRules({ row, entry, catalog, selection, coverage, nameOf, state, detail = false }) {
  const outline = useContext(RoleOutline);
  const principal = ['person', 'screen', 'service'].includes(selection.kind);
  const category = entry && (ACTIONS.entry[entry.access] ?? (!row && (entry.unchecked ? ACTIONS.self : ACTIONS.missingRule)));
  if (category) return <span className="access-map__rule">{category}</span>;
  const roles = row.roles?.slice().sort(roleOrder);
  const { who, evidence, relation, authorityLine, way } = requirements(row);
  const conditionsOnly = roles?.length === 0;
  const names = roles?.map(role => nameOf('role', role.id) || role.id).join(', ');
  const selected = selection.kind === 'role' && roles?.find(role => role.id === selection.id);
  const selectedRole = selection.kind === 'role' && (roles == null ? ACTIONS.roleUnknown
    : selected ? directSource(selected, row.id, outline) ?? ACTIONS.inRole : ACTIONS.outside);
  const result = principal && (entry ? coverage.operation(entry) : coverage.permission(row.id));
  const extra = extras(row, entry, catalog);
  const checks = join([relation, authorityLine, evidence, way]);
  const more = roles?.length > 0 && (checks || extra || row.limited > 0 || row.exceptions?.deny > 0 || entry?.unchecked);
  // The full detail already names the action, links its roles and explains each check.
  if (detail) {
    if (!result && !(selectedRole && roles) && !more) return null;
    return <span className="access-map__rule">
      {result ? <Outcome result={result} row={row} catalog={catalog} /> : roles && selectedRole}
      {more && <span className="access-map__note">{ACTIONS.roleOnly}</span>}
    </span>;
  }
  const expanded = !entry && state?.permission === row.id;
  const main = roles == null ? ACTIONS.roleUnknown : names || (!expanded && (join([relation ?? who, authorityLine]) || ACTIONS.noRole));
  const notes = join([
    !expanded && conditionsOnly && relation && who, !expanded && conditionsOnly && evidence, extra,
    !expanded && settings(row), !expanded && row.limited > 0 && ACTIONS.limited, entry?.unchecked && ACTIONS.self,
  ]);
  return <span className="access-map__rule">
    {entry && <span>{titleOf(row)}</span>}
    {result ? <Outcome result={result} row={row} catalog={catalog} /> : <>
      <span>{selectedRole || main}</span>
      {selectedRole && <span className="access-map__note">{main}</span>}
    </>}
    {more && <span className="access-map__note">{join([ACTIONS.roleOnly, !expanded && !principal && checks])}</span>}
    {notes && <span className="access-map__note">{notes}</span>}
  </span>;
}

// The map combines named actions and separate grants under the same source.
function directSource(role, action, outline) {
  if (role.how !== 'direct' || role.from || role.pattern) return null;
  const definition = outline?.definitions?.get(role.id);
  if (!definition) return outline?.policy ? ACTIONS.sourceUnknown : ACTIONS.directOrGrant;
  return definition.has(action) ? null : ACTIONS.separateGrant;
}

function source(role, nameOf, action, outline) {
  const parent = role.from && (nameOf('role', role.from) || role.from);
  const via = parent && ACTIONS.inherited(parent);
  if (role.pattern) {
    // The server supplies a display label, including any scope qualifiers.
    const named = role.pattern === action || role.pattern.startsWith(action + ' (');
    const scope = named ? ROLE_EDIT.onePermission
      : role.pattern.endsWith('*') ? ACTIONS.future : ACTIONS.matchingLater;
    return <>{via || ACTIONS.pattern} <code>{role.pattern}</code> {scope}</>;
  }
  if (via || role.how !== 'direct') return via || PERMISSION_PAGE.how[role.how];
  const direct = directSource(role, action, outline);
  if (direct) return direct;
  const definition = outline.definitions.get(role.id);
  const summary = outline.policy.roles.find(item => item.id === role.id);
  const builtIn = outline.roster?.find(item => item.id === role.id)?.builtIn;
  const sources = roleSources(summary, definition, builtIn);
  const own = sources.own(action)?.node;
  const paths = sources.paths.get(action);
  return paths ? <Sources own={own} paths={paths} /> : own ?? ACTIONS.sourceUnknown;
}

export function RuleDetails({ row, toRole, nameOf }) {
  const outline = useContext(RoleOutline);
  const { who, evidence, way, relation, authorityLine } = requirements(row);
  const scope = row.scope === 'person' ? ACTIONS.personal : row.scope === 'system' ? ACTIONS.system : ACTIONS.household;
  return <div>
    <h3>{HEADING.rolesGive}</h3>
    {Array.isArray(row.defaultRoles) && <p>{PERMISSION_PAGE.defaults(row.defaultRoles)}</p>}
    {row.roles == null ? <p>{ACTIONS.roleUnknown}</p> : row.roles.length === 0 ? <p>{ACTIONS.noRole}</p>
      : <dl className="access-map__sources">{row.roles.slice().sort(roleOrder).map(role => <div key={role.id}>
        <dt><Link to={toRole(role.id)}>{nameOf('role', role.id) || role.id}</Link></dt>
        <dd>{source(role, nameOf, row.id, outline)}</dd>
      </div>)}</dl>}
    {settings(row) && <p>{settings(row)} {row.exceptions?.deny > 0 && ACTIONS.denial}</p>}
    {row.limited == null ? <p>{ACTIONS.assignmentUnknown}</p> : row.limited > 0 && <p>{counted(row.limited, ACTIONS.limited.toLowerCase())}</p>}
    <h3>{ACTIONS.conditions}</h3>
    <p>{join([scope, who, evidence, way])}</p>
    {(relation || authorityLine) && <p>{join([relation, authorityLine])}</p>}
    <p>{ACTIONS.grant}</p>
    {row.sensitive && <p className="access-map__note">{capital(TREE.sensitiveWord)}</p>}
  </div>;
}
