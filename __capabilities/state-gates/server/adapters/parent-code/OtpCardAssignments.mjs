import { createHash, createHmac, randomUUID } from 'node:crypto';
import { validId } from '../../domain/services/ScopedTotp.mjs';

const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('base64url');
const token = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(value);

export function validOwners(owners) {
  return Array.isArray(owners) && owners.length > 0
    && owners.every(owner => validId(owner?.id) && Object.keys(owner).length === 2
      && (owner.type === 'user' || (owners.length === 1 && owner.type === 'role')))
    && new Set(owners.map(owner => owner.id)).size === owners.length;
}

export function assignmentSubject({ cardId, owners, revision, requestId }) {
  const change = [cardId, revision, owners.map(owner => [owner.type, owner.id])];
  return 'assign:' + requestId + ':' + digest(change);
}

function records(document) {
  if (document == null) return new Map();
  if (document.version !== 1 || !Array.isArray(document.cards)) return null;
  const rows = new Map();
  for (const row of document.cards) {
    if (!validId(row?.id) || rows.has(row.id) || !validOwners(row.owners)
      || !token(row.binding) || !validId(row.changeId)) return null;
    rows.set(row.id, row);
  }
  return rows;
}

// The file location, original owner, credential id, enrollment step and key
// are immutable. Never move a secret into an assignment or expose its binding.
export function resolveCardAssignments({ householdId, credentials, active, document }) {
  const rows = records(document);
  const cards = [];
  const bindings = new Map();
  const resolved = [];
  for (const entry of active) {
    const { key, proof, enrollmentStep } = entry;
    const { credentialId: id, owner } = proof;
    if (proof.kind !== 'card') {
      resolved.push(entry);
      continue;
    }
    if (!rows) continue; // Malformed metadata cannot restore a prior card owner.
    const row = rows.get(id);
    if (enrollmentStep == null) {
      if (!row) resolved.push(entry);
      continue;
    }
    const source = credentials.find(item => item.id === id).sourceUser ?? null;
    const binding = createHmac('sha256', key).update(JSON.stringify([
      'otp-assignment/v1', householdId, source, id, key.length, enrollmentStep, owner.type, owner.id,
    ])).digest('base64url');
    bindings.set(id, binding);
    const owners = !row ? [owner] : row.binding === binding ? row.owners : [];
    const revision = digest([binding, row?.changeId ?? null, owners.map(o => [o.type, o.id])]);
    cards.push({ id, owners, revision });
    if (!owners.length) continue; // A reused ID needs explicit re-assignment.
    const effective = owners.length === 1 ? owners[0] : { type: 'users', ids: owners.map(o => o.id) };
    resolved.push({ ...entry, proof: { ...proof, owner: effective } });
  }
  return {
    active: resolved,
    cards: rows ? cards : null,
    change(id, owners) {
      if (!rows || !bindings.has(id) || !validOwners(owners)) throw new Error('Invalid assignment');
      rows.set(id, { id, binding: bindings.get(id), changeId: randomUUID(), owners });
      return { version: 1, cards: [...rows.values()] };
    },
  };
}
