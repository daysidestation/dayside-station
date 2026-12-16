/**
 * Pure helpers for the Home Assistant bridge admin page: readable names for
 * gates, subjects and triggers, the rows each table shows (candidates joined
 * with what is exposed), and the body PUT /admin/exposure takes.
 */

export const BRIDGE_API = '/api/v1/home-assistant/admin';

/** `homework_done` → `Homework done`. */
export function humanize(id) {
  const text = String(id ?? '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? text[0].toUpperCase() + text.slice(1) : '';
}

const lowerFirst = text => (text ? text[0].toLowerCase() + text.slice(1) : text);

/** A gate id's readable name: its last segment (`school.homework_done` → `Homework done`). */
export function gateLabel(gateId) {
  const parts = String(gateId).split('.');
  return humanize(parts[parts.length - 1]);
}

/** The part of a gate id before its name (`school.homework_done` → `School`). */
export function gateArea(gateId) {
  const parts = String(gateId).split('.');
  return parts.length > 1 ? humanize(parts.slice(0, -1).join(' ')) : '';
}

/** `{username → display name}` from the admin household read. */
export function memberNames(household) {
  const names = new Map();
  for (const member of household?.members ?? []) {
    if (member?.username) names.set(member.username, member.display_name || member.username);
  }
  return names;
}

export function subjectName(subject, names) {
  if (subject.kind === 'household') return 'Household';
  if (subject.kind === 'learner') return names.get(subject.id) ?? humanize(subject.id);
  return humanize(subject.id);
}

export function defaultGateName(gateId, subject, names) {
  if (subject.kind === 'household') return gateLabel(gateId);
  return `${subjectName(subject, names)} ${lowerFirst(gateLabel(gateId))}`;
}

/** The entity id HA derives from the device name and the entity name. */
export function slug(name) {
  const plain = String(name ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, ''); // combining accents left by NFKD
  return plain
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function entityId(platform, name) {
  return `${platform}.dayside_station_${slug(name)}`;
}

export const sameSubject = (a, b) => a?.kind === b?.kind && a?.id === b?.id;
export const gateKey = (gateId, subject) => `${gateId}|${subject.kind}|${subject.id}`;

/**
 * NFC separators, as device-dispatch's canonicalizeNfcUid drops them
 * (`__capabilities/device-dispatch/server/domain/nfcUid.mjs`): `_`, `:`, `-`
 * and whitespace. Anything else (a `.`) is part of the uid.
 */
const NFC_SEPARATORS = /[_:\-\s]/g;

/** canonicalizeNfcUid, ported: `04:A1` → `04a1`. */
export function nfcUid(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim().replace(NFC_SEPARATORS, '').toLowerCase();
}

/**
 * voiceKeyword, ported from device-dispatch's VoiceResolver: lowercase, each
 * run of non-letters/digits becomes `_`, trimmed of `_`. `Play Jazz!` → `play_jazz`.
 */
export function voiceKeyword(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/^_+|_+$/g, '');
}

/** A trigger value the way the server keys it (Exposure.mjs), so a candidate finds its exposed entry. */
export function canonicalValue(type, value) {
  if (type === 'nfc') return nfcUid(value);
  if (type === 'voice') return voiceKeyword(value);
  return String(value ?? '').trim().toLowerCase();
}

export const triggerKey = t => `${t.location}|${t.type}|${canonicalValue(t.type, t.value)}`;

/**
 * The unique id the server derives for an exposed entry (Exposure.mjs:
 * kind and parts joined by `__`), so a preview row can be named from what
 * is on screen now. Trigger values use the server's canonical form.
 */
export function uniqueIdOf(kind, entry) {
  if (kind === 'gate') return ['gate', entry.id, entry.subject.kind, entry.subject.id].join('__');
  const value = canonicalValue(entry.type, entry.value);
  return ['trigger', entry.location, entry.type, value].join('__');
}

/** The exposure as PUT takes it: no derived ids. */
export function exposureBody(exposure) {
  return {
    gates: (exposure?.gates ?? []).map(gate => ({
      id: gate.id,
      subject: { kind: gate.subject.kind, id: gate.subject.id },
      name: gate.name,
    })),
    triggers: (exposure?.triggers ?? []).map(trigger => ({
      location: trigger.location,
      type: trigger.type,
      value: trigger.value,
      name: trigger.name,
      inbound: trigger.inbound === true,
      outbound: trigger.outbound === true,
    })),
  };
}

/**
 * One group per gate: a row for each subject the gate applies to, on or off,
 * plus any exposed entry no candidate covers (a gate no longer in the policy,
 * a subject that left), so it can still be turned off.
 */
export function gateGroups({ candidates, exposure, names }) {
  const subjects = candidates?.subjects ?? [];
  const exposed = new Map((exposure?.gates ?? []).map(g => [gateKey(g.id, g.subject), g]));
  const groups = new Map();
  const groupFor = (gateId, subjectKinds, inPolicy) => {
    if (!groups.has(gateId)) {
      groups.set(gateId, {
        gateId,
        label: gateLabel(gateId),
        area: gateArea(gateId),
        subjectKinds,
        inPolicy,
        rows: [],
      });
    }
    return groups.get(gateId);
  };
  const seen = new Set();
  for (const gate of candidates?.gates ?? []) {
    const group = groupFor(gate.id, gate.subjectKinds ?? [], true);
    for (const subject of subjects.filter(s => group.subjectKinds.includes(s.kind))) {
      const key = gateKey(gate.id, subject);
      seen.add(key);
      group.rows.push(gateRow(gate.id, subject, exposed.get(key), names));
    }
  }
  for (const [key, entry] of exposed) {
    if (seen.has(key)) continue;
    const group = groupFor(entry.id, [entry.subject.kind], false);
    group.rows.push(gateRow(entry.id, entry.subject, entry, names));
  }
  return [...groups.values()];
}

function gateRow(gateId, subject, entry, names) {
  return {
    key: gateKey(gateId, subject),
    gateId,
    subject,
    subjectName: subjectName(subject, names),
    entry: entry ?? null,
    defaultName: defaultGateName(gateId, subject, names),
  };
}

/**
 * One group per location: each catalog trigger, plus exposed triggers the
 * catalog cannot list (barcode, voice), which are the hand-added ones.
 */
export function triggerGroups({ candidates, exposure }) {
  const exposed = new Map((exposure?.triggers ?? []).map(t => [triggerKey(t), t]));
  const catalog = candidates?.triggers ?? [];
  const labelLocations = new Map();
  for (const t of catalog) {
    const locations = labelLocations.get(t.label) ?? new Set();
    labelLocations.set(t.label, locations.add(t.location));
  }
  const groups = new Map();
  const groupFor = location => {
    if (!groups.has(location)) {
      groups.set(location, { location, label: humanize(location), rows: [] });
    }
    return groups.get(location).rows;
  };
  const seen = new Set();
  for (const t of catalog) {
    const key = triggerKey(t);
    seen.add(key);
    const shared = (labelLocations.get(t.label)?.size ?? 0) > 1;
    groupFor(t.location).push({
      key,
      location: t.location,
      type: t.type,
      value: t.value,
      label: humanize(t.label),
      entry: exposed.get(key) ?? null,
      manual: false,
      defaultName: shared ? `${humanize(t.location)} ${t.label}` : humanize(t.label),
    });
  }
  for (const [key, entry] of exposed) {
    if (seen.has(key)) continue;
    groupFor(entry.location).push({
      key,
      location: entry.location,
      type: entry.type,
      value: entry.value,
      label: entry.name,
      entry,
      manual: true,
      defaultName: entry.name,
    });
  }
  return [...groups.values()];
}

export const PLATFORM_LABELS = { binary_sensor: 'Sensor', button: 'Button', event: 'Event' };

export const SKIP_REASONS = {
  GATE_NOT_IN_POLICY: 'Not shown: the gate is not in the state gates policy',
};

export const CANDIDATE_PARTS = {
  gates: 'State gates',
  subjects: 'Learners and rooms',
  triggers: 'Triggers',
};
