/**
 * RequestType and the approvals config (`state-gates/approvals.yml`,
 * schema `dayside.approvals/v1`): what can be asked, by which device, for whom,
 * of whom, and on what terms.
 *
 * `parseApprovalConfig` checks the whole document and answers every error with
 * the YAML path it is at; one error refuses the whole file. Pure: the caller
 * passes the household's users and devices.
 *
 * @module approvals/domain/RequestType
 */
import { QuorumRule } from './QuorumRule.mjs';
import { TERM_FIELDS, normalizeTerms } from './ApprovalTerms.mjs';
import { ApprovalError } from './ApprovalError.mjs';

export const APPROVALS_SCHEMA = 'dayside.approvals/v1';
export const TIERS = Object.freeze(['low', 'high']);
export const EXPIRY_OUTCOMES = Object.freeze(['deny', 'approve']);
export const DENY_MESSAGE_MODES = Object.freeze(['off', 'optional', 'required']);
export const ATTENTION_LEVELS = Object.freeze(['passive', 'heads-up', 'wake', 'full-screen']);
export const MAX_PRESETS = 3;
/** `approvers: subject`: the subject alone is asked, and only they may decide (an admin confirming it is them). */
export const SELF_APPROVERS = 'subject';
/** `grant: handoff`: a grant is handed to the composition's handoff for its type instead of published as a claim here. */
export const GRANT_MODES = Object.freeze(['claim', 'handoff']);

const TYPE_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const GROUP_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const PRESET_ID = /^[a-z0-9][a-z0-9-]{0,15}$/;
const NAMESPACED = /^[a-z0-9][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)+$/;
const DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

const TOP_KEYS = ['schema', 'approver_groups', 'request_types'];
const TYPE_KEYS = ['label', 'entitlement', 'claim_type', 'subjects', 'requesters', 'approvers', 'escalate_after',
  'quorum', 'tier', 'requires_unlock', 'expires_after', 'on_expiry', 'attention', 'limits', 'deny_message', 'conditions', 'grant'];
const CONDITION_KEYS = ['default_terms', 'presets', 'custom', 'minutes', 'scope'];
const ATTENTION_KEYS = ['level', 'vibration', 'sound', 'timeoutSec', 'critical'];

/** An ISO-8601 duration (days, hours, minutes, seconds) in milliseconds, or null when it is not one. */
export function parseDurationMs(value) {
  if (typeof value !== 'string') return null;
  const match = DURATION.exec(value);
  if (!match || value === 'P' || value.endsWith('T')) return null;
  const [, d = 0, h = 0, m = 0, s = 0] = match.map((part) => (part === undefined ? 0 : Number(part)));
  const ms = (((Number(d) * 24 + Number(h)) * 60 + Number(m)) * 60 + Number(s)) * 1000;
  return ms > 0 ? ms : null;
}

const isMapping = (value) => value != null && typeof value === 'object' && !Array.isArray(value);

/** One configured request type, checked. */
export class RequestType {
  constructor(props) {
    Object.assign(this, props);
    Object.freeze(this);
  }

  /** The proof an approval must be signed with: the biometric key on a high tier. A deny needs only the device key (ApprovalActions.proofStrengthFor). */
  get proofStrength() { return this.tier === 'high' ? 'biometric' : 'device'; }

  /** True when a grant is handed off rather than published by approvals. */
  get handoff() { return this.grant === 'handoff'; }

  /** Who is asked, in order, and how many must approve, for a request about this subject. */
  ruleFor(subjectId) {
    return this.selfApproval ? new QuorumRule({ approvers: [subjectId], quorum: 1 }) : this.quorumRule;
  }
}

/**
 * @param {unknown} document - the parsed YAML
 * @param {{users: string[], devices: string[]}} household
 * @returns {{ok: true, config: {groups: Object<string, string[]>, types: Map<string, RequestType>}}
 *   | {ok: false, errors: {path: string, message: string}[]}}
 */
export function parseApprovalConfig(document, { users = [], devices = [] } = {}) {
  const errors = [];
  const fail = (path, message) => { errors.push({ path, message }); };
  const knownUsers = new Set(users);
  const knownDevices = new Set(devices);
  const unknownKeys = (value, allowed, path, report = fail) => {
    for (const key of Object.keys(value)) if (!allowed.includes(key)) report(`${path}.${key}`, 'unknown key');
  };

  if (!isMapping(document)) return { ok: false, errors: [{ path: '$', message: 'the file is not a mapping' }] };
  unknownKeys(document, TOP_KEYS, '$');
  if (document.schema !== APPROVALS_SCHEMA) fail('schema', `must be ${APPROVALS_SCHEMA}`);

  const groups = {};
  const rawGroups = document.approver_groups ?? {};
  if (!isMapping(rawGroups)) fail('approver_groups', 'must be a mapping');
  else {
    for (const [groupId, members] of Object.entries(rawGroups)) {
      const path = `approver_groups.${groupId}`;
      if (!GROUP_ID.test(groupId)) fail(path, 'group ids are lower case letters, digits, - and _');
      if (!Array.isArray(members) || !members.length) { fail(path, 'must list at least one user'); continue; }
      members.forEach((member, i) => { if (!knownUsers.has(member)) fail(`${path}[${i}]`, `unknown user ${member}`); });
      groups[groupId] = [...members];
    }
  }

  const types = new Map();
  const rawTypes = document.request_types;
  if (!isMapping(rawTypes)) fail('request_types', 'must be a mapping');
  else {
    for (const [typeId, raw] of Object.entries(rawTypes)) {
      const type = parseType(typeId, raw, { groups, knownUsers, knownDevices, fail, unknownKeys });
      if (type) types.set(typeId, type);
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, config: { groups, types } };
}

function parseType(typeId, raw, { groups, knownUsers, knownDevices, fail, unknownKeys }) {
  const base = `request_types.${typeId}`;
  let failed = false;
  const err = (path, message) => { failed = true; fail(path, message); };
  const unknown = (value, allowed, path) => unknownKeys(value, allowed, path, err);
  if (!TYPE_ID.test(typeId)) err(base, 'type ids are lower case letters, digits, . and -');
  if (!isMapping(raw)) { err(base, 'must be a mapping'); return null; }
  unknown(raw, TYPE_KEYS, base);

  const label = raw.label;
  if (typeof label !== 'string' || label.length < 1 || label.length > 60) err(`${base}.label`, 'must be 1-60 characters');
  if (typeof raw.entitlement !== 'string' || !NAMESPACED.test(raw.entitlement)) err(`${base}.entitlement`, 'must be an entitlement id such as piano.games');
  const grant = raw.grant ?? 'claim';
  if (!GRANT_MODES.includes(grant)) err(`${base}.grant`, `must be one of ${GRANT_MODES.join(', ')}`);
  if (grant === 'handoff') {
    if (raw.claim_type != null) err(`${base}.claim_type`, 'a handoff type publishes no claim of its own');
  } else if (typeof raw.claim_type !== 'string' || !NAMESPACED.test(raw.claim_type)) err(`${base}.claim_type`, 'must be a claim type id');

  const subjects = Array.isArray(raw.subjects) ? raw.subjects : null;
  if (!subjects || !subjects.length) err(`${base}.subjects`, 'must list at least one user');
  else subjects.forEach((s, i) => { if (!knownUsers.has(s)) err(`${base}.subjects[${i}]`, `unknown user ${s}`); });

  const requesters = Array.isArray(raw.requesters) ? raw.requesters : null;
  if (!requesters || !requesters.length) err(`${base}.requesters`, 'must list at least one device');
  else requesters.forEach((d, i) => { if (!knownDevices.has(d)) err(`${base}.requesters[${i}]`, `unknown device ${d}`); });

  let approvers = null;
  const selfApproval = raw.approvers === SELF_APPROVERS;
  if (selfApproval) {
    if ((raw.quorum ?? 1) !== 1) err(`${base}.quorum`, 'a type the subject approves has a quorum of 1');
    if (raw.escalate_after != null) err(`${base}.escalate_after`, 'a type the subject approves has no one to escalate to');
  } else if (typeof raw.approvers === 'string') {
    approvers = groups[raw.approvers] ?? null;
    if (!approvers) err(`${base}.approvers`, `unknown approver group ${raw.approvers}`);
  } else if (Array.isArray(raw.approvers) && raw.approvers.length) {
    approvers = raw.approvers;
    approvers.forEach((u, i) => { if (!knownUsers.has(u)) err(`${base}.approvers[${i}]`, `unknown user ${u}`); });
  } else err(`${base}.approvers`, 'must be a group name or a list of users');

  const escalateAfterMs = raw.escalate_after == null ? null : parseDurationMs(raw.escalate_after);
  if (raw.escalate_after != null && escalateAfterMs == null) err(`${base}.escalate_after`, 'must be an ISO-8601 duration such as PT5M');
  const quorum = raw.quorum ?? 1;
  let rule = null;
  if (selfApproval) rule = null;
  else if (approvers && !failed) {
    try {
      rule = new QuorumRule({ approvers, quorum, escalateAfterMs });
    } catch (error) {
      err(`${base}.${/quorum/.test(error.message) ? 'quorum' : 'approvers'}`, error.message);
    }
  } else if (!Number.isInteger(quorum) || quorum < 1) err(`${base}.quorum`, 'must be a whole number from 1');

  const tier = raw.tier ?? 'low';
  if (!TIERS.includes(tier)) err(`${base}.tier`, `must be one of ${TIERS.join(', ')}`);
  const requiresUnlock = raw.requires_unlock ?? true;
  if (typeof requiresUnlock !== 'boolean') err(`${base}.requires_unlock`, 'must be true or false');
  const expiresAfterMs = parseDurationMs(raw.expires_after ?? 'PT20M');
  if (expiresAfterMs == null) err(`${base}.expires_after`, 'must be an ISO-8601 duration such as PT20M');
  else if (expiresAfterMs > 24 * 3600_000) err(`${base}.expires_after`, 'must be at most a day');
  const onExpiry = raw.on_expiry ?? 'deny';
  if (!EXPIRY_OUTCOMES.includes(onExpiry)) err(`${base}.on_expiry`, `must be one of ${EXPIRY_OUTCOMES.join(', ')}`);
  const denyMessage = raw.deny_message ?? 'optional';
  if (!DENY_MESSAGE_MODES.includes(denyMessage)) err(`${base}.deny_message`, `must be one of ${DENY_MESSAGE_MODES.join(', ')}`);

  const attention = parseAttention(raw.attention, `${base}.attention`, err, unknown);
  const limits = parseLimits(raw.limits, `${base}.limits`, err, unknown);
  const conditions = parseConditions(raw.conditions, `${base}.conditions`, err, unknown);

  if (failed) return null;
  return new RequestType({
    id: typeId, label, entitlement: raw.entitlement, claimType: grant === 'handoff' ? null : raw.claim_type, grant, selfApproval,
    subjects: Object.freeze([...subjects]), requesters: Object.freeze([...requesters]),
    quorumRule: rule, tier, requiresUnlock, expiresAfterMs, onExpiry, denyMessage,
    attention, limits, conditions,
  });
}

function parseAttention(raw, path, err, unknownKeys) {
  const value = raw ?? { level: 'full-screen', vibration: 'double' };
  if (!isMapping(value)) { err(path, 'must be a mapping'); return null; }
  unknownKeys(value, ATTENTION_KEYS, path);
  if (value.level != null && !ATTENTION_LEVELS.includes(value.level)) err(`${path}.level`, `must be one of ${ATTENTION_LEVELS.join(', ')}`);
  return Object.freeze({ ...value });
}

function parseLimits(raw, path, err, unknownKeys) {
  const value = raw ?? {};
  if (!isMapping(value)) { err(path, 'must be a mapping'); return null; }
  unknownKeys(value, ['open_per_subject', 'per_day'], path);
  const openPerSubject = value.open_per_subject ?? 1;
  const perDay = value.per_day ?? null;
  if (!Number.isInteger(openPerSubject) || openPerSubject < 1 || openPerSubject > 10) err(`${path}.open_per_subject`, 'must be a whole number 1-10');
  if (perDay != null && (!Number.isInteger(perDay) || perDay < 1 || perDay > 100)) err(`${path}.per_day`, 'must be a whole number 1-100');
  return Object.freeze({ openPerSubject, perDay });
}

function parseConditions(raw, path, err, unknownKeys) {
  if (!isMapping(raw)) { err(path, 'must be a mapping with default_terms'); return null; }
  unknownKeys(raw, CONDITION_KEYS, path);
  const terms = (value, at) => {
    try { return normalizeTerms(value); } catch (error) { err(at, error.message); return null; }
  };
  const defaultTerms = terms(raw.default_terms, `${path}.default_terms`);
  if (defaultTerms?.scope) err(`${path}.default_terms.scope`, 'default terms cannot name an item');

  const presets = [];
  const rawPresets = raw.presets ?? [];
  if (!Array.isArray(rawPresets) || rawPresets.length > MAX_PRESETS) err(`${path}.presets`, `must be a list of at most ${MAX_PRESETS}`);
  else {
    const ids = new Set();
    rawPresets.forEach((preset, i) => {
      const at = `${path}.presets[${i}]`;
      if (!isMapping(preset)) { err(at, 'must be {id, label, terms}'); return; }
      unknownKeys(preset, ['id', 'label', 'terms'], at);
      if (typeof preset.id !== 'string' || !PRESET_ID.test(preset.id)) err(`${at}.id`, 'must be 1-16 lower case letters, digits and -');
      else if (ids.has(preset.id)) err(`${at}.id`, `repeats ${preset.id}`);
      ids.add(preset.id);
      if (typeof preset.label !== 'string' || preset.label.length < 1 || preset.label.length > 20) err(`${at}.label`, 'must be 1-20 characters');
      const presetTerms = terms(preset.terms, `${at}.terms`);
      if (presetTerms?.scope) err(`${at}.terms.scope`, 'a preset cannot name an item');
      presets.push(Object.freeze({ id: preset.id, label: preset.label, terms: Object.freeze(presetTerms) }));
    });
  }

  const custom = raw.custom ?? [];
  if (!Array.isArray(custom) || custom.some((field) => !TERM_FIELDS.includes(field)) || new Set(custom).size !== custom.length) {
    err(`${path}.custom`, `must list distinct fields of ${TERM_FIELDS.join(', ')}`);
  }
  let minutes = null;
  if (raw.minutes != null) {
    const m = raw.minutes;
    if (!isMapping(m) || !Number.isInteger(m.min) || !Number.isInteger(m.max) || m.min < 1 || m.max > 1440 || m.min > m.max
      || Object.keys(m).some((key) => !['min', 'max'].includes(key))) {
      err(`${path}.minutes`, 'must be {min, max}, whole minutes 1-1440, min <= max');
    } else minutes = Object.freeze({ min: m.min, max: m.max });
  } else if (Array.isArray(custom) && custom.includes('minutes')) err(`${path}.minutes`, 'is required when custom offers minutes');
  if (raw.scope != null && !(isMapping(raw.scope) && raw.scope.from === 'request' && Object.keys(raw.scope).length === 1)) {
    err(`${path}.scope`, 'must be {from: request}');
  }
  if (Array.isArray(custom) && custom.includes('scope') && raw.scope == null) err(`${path}.scope`, 'is required when custom offers scope');
  return Object.freeze({
    defaultTerms: Object.freeze(defaultTerms), presets: Object.freeze(presets),
    custom: Object.freeze(Array.isArray(custom) ? [...custom] : []), minutes,
  });
}

/** Refuses a check the type cannot answer (thrown as ApprovalError). Used by tests and callers that need one type. */
export function requireType(types, typeId) {
  const type = types.get(typeId);
  if (!type) throw new ApprovalError('UNKNOWN_TYPE', `no request type ${typeId}`);
  return type;
}
