import { scheduleTimeout } from '#system/scheduling/timeout.mjs';
import { sha256Text } from '#system/utils/sha256.mjs';
import { canonicalizeNfcUid } from '../domain/nfcUid.mjs';
import { normalizeNfcAction } from '../domain/NfcAssignment.mjs';
import { isContentKey } from '../domain/services/NfcResolver.mjs';

function fail(status = 400) {
  throw Object.assign(new Error('NFC command refused'), { status });
}

export function completeUid(raw) {
  if (typeof raw !== 'string' || !/^[a-f0-9]{2}(?:[_:\s-]?[a-f0-9]{2}){1,9}$/i.test(raw.trim())) fail();
  return canonicalizeNfcUid(raw);
}

const validSource = (key) => isContentKey(key) && !['path', 'shuffle', 'prototype', 'constructor'].includes(key);

// Object keys follow UTF-16 lexical order. JSON.stringify supplies the wire
// spelling of numbers and strings, with UTF-8 encoding at the hash boundary.
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ':' + canonical(value[key]))
        .join(',') +
      '}'
    );
  }
  if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)) fail();
  return JSON.stringify(value);
}

export function normalizeCommand(command) {
  const { op, revision, contentId, personId, trigger } = command;
  const uid = command.uid === undefined && op === 'read' ? undefined : completeUid(command.uid);
  const count = [contentId, personId, trigger].filter((value) => value !== undefined).length;
  if (op === 'read' && !count && revision === undefined) return { op, uid };
  if (typeof revision !== 'string' || !/^[a-f0-9]{32}$/.test(revision)) fail();
  if (op === 'remove' && !count) return { op, uid, revision };
  if (op !== 'map' || count !== 1) fail();
  if (typeof personId === 'string' && personId.trim()) return { op, uid, revision, personId: personId.trim() };
  if (typeof contentId === 'string') {
    const match = /^([a-z][a-z0-9_-]{0,15}):([^\s:][^\s]{0,62})$/i.exec(contentId.trim());
    if (!match || !validSource(match[1].toLowerCase())) fail();
    return { op, uid, revision, contentId: match[1].toLowerCase() + ':' + match[2] };
  }
  try {
    const { content, ...value } = normalizeNfcAction(trigger);
    if (content && !validSource(content.key)) fail();
    if (
      Object.keys(trigger).some(
        (k) => !Object.hasOwn(value, k) || (typeof value[k] === 'string' && typeof trigger[k] !== 'string'),
      )
    )
      fail();
    canonical(value);
    return { op, uid, revision, trigger: value };
  } catch {
    fail();
  }
}

export function mutationSubject(requestId, { op, uid, revision, ...value }) {
  const digest = sha256Text(canonical(value));
  return ['v2', op, uid, requestId, revision, digest].join(':');
}

export class NfcTagManager {
  #cache = new Map();
  #pending = new Map();
  #batch = null;

  constructor({
    tags,
    householdId,
    userService,
    triggerConfig,
    nfcUsage,
    describeContent,
    ambienceOptions,
    targetAllowed = () => false,
  }) {
    Object.assign(this, {
      tags,
      householdId,
      userService,
      triggerConfig,
      nfcUsage,
      describeContent,
      targetAllowed,
      ambienceOptions,
    });
  }

  acceptsUid(uid) {
    return [8, 14, 20].includes(uid.length) || this.tags.hasNfcTag(uid);
  }

  async #metadata(id) {
    if (!this.describeContent || this.#cache.get(id)?.expires > Date.now()) return;
    if (this.#pending.has(id)) return this.#pending.get(id);
    const request = Promise.resolve().then(() => this.describeContent(id)).catch(() => null).then(info => {
      const previous = this.#cache.get(id)?.info;
      this.#cache.delete(id);
      if (this.#cache.size >= 512) this.#cache.delete(this.#cache.keys().next().value);
      this.#cache.set(id, { info: info || previous, expires: Date.now() + (info ? 600_000 : 60_000) });
    }).finally(() => this.#pending.delete(id));
    this.#pending.set(id, request);
    return request;
  }

  // Share at most four catalog workers across all polling clients. A slow
  // catalog may fill the cache in the background after the list is returned.
  async #enrichList() {
    if (!this.describeContent) return;
    if (!this.#batch) {
      const ids = new Set();
      for (const { content } of this.tags.listNfcTags()) {
        const id = content?.contentId;
        if (id && !(this.#cache.get(id)?.expires > Date.now())) ids.add(id);
        if (ids.size === 64) break;
      }
      if (!ids.size) return;
      const queue = ids.values();
      const worker = async () => {
        for (const id of queue) await this.#metadata(id);
      };
      this.#batch = Promise.all(Array.from({ length: 4 }, worker)).finally(() => { this.#batch = null; });
    }
    let cancel;
    try {
      await Promise.race([this.#batch, new Promise(resolve => { cancel = scheduleTimeout(resolve, 1500); })]);
    } finally {
      cancel?.();
    }
  }

  #people() {
    return (this.userService?.getHouseholdRoster(this.householdId) ?? []).map(({ id, name, thumb }) => ({
      id,
      name: name || id,
      thumb: thumb || '/api/v1/static/img/users/' + encodeURIComponent(id),
    }));
  }

  #row({ uid, kind, content, personId, action, note, editable }, people) {
    if (kind === 'sticker') kind = 'action';
    const person = people.find((p) => p.id === personId);
    const info = this.#cache.get(content?.contentId)?.info;
    const usage = this.nfcUsage?.usageFor(uid);
    const title =
      kind === 'person'
        ? (person?.name ?? 'Missing profile')
        : kind === 'content'
          ? info?.title || note || content.contentId
          : kind === 'action'
            ? note || action?.action || 'Protected trigger'
            : note || 'Unassigned';
    const subtitle =
      kind === 'person'
        ? person?.id ?? null
        : kind === 'content'
          ? [info?.credit, content.contentId].filter(Boolean).join(' · ')
          : kind === 'action'
            ? editable
              ? action?.action === 'ambience' ? [action.target, action.level, action.theme].filter(Boolean).join(' · ') : action?.action
              : 'Protected trigger'
            : null;
    return {
      uid,
      kind,
      title,
      subtitle,
      ...(info?.credit ? { credit: info.credit } : {}),
      thumb: person?.thumb ?? info?.thumb ?? null,
      lastUsedAtMs: usage?.lastUsedAtMs ?? null,
      lastReader: usage?.lastReader ?? null,
      editable,
    };
  }

  async #rooms() {
    try {
      return (await this.ambienceOptions()).filter(room => this.targetAllowed(room.id) === true);
    } catch {
      return [];
    }
  }

  async #detail(uid, context) {
    let tag = this.tags.describeNfcTag(uid);
    if (tag.content) {
      await this.#metadata(tag.content.contentId);
      tag = this.tags.describeNfcTag(uid);
    }
    const people = this.#people();
    const row = this.#row({ uid, ...tag }, people);
    const { title, thumb, kind, editable } = row;
    let mapping = null;
    if (kind === 'person') mapping = { title, thumb, personId: tag.personId };
    if (kind === 'content') mapping = { title, thumb, contentId: tag.content.contentId, credit: row.credit ?? null };
    if (kind === 'action') {
      const { content, ...trigger } = tag.action ?? {};
      mapping = editable && tag.action ? { title, trigger } : { title, protected: true };
    }
    if (mapping?.trigger?.action === 'ambience' && !context.canMap && this.ambienceOptions) {
      const { target, level, theme } = mapping.trigger;
      const room = (await this.#rooms()).find(entry => entry.id === target);
      const selected = room?.levels.find(entry => entry.id === level);
      const themeLabel = theme
        ? selected?.themes.find(entry => entry.id === theme)?.label || theme + ' (unavailable)'
        : selected?.automatic === false ? 'Automatic (unavailable)' : 'Automatic';
      mapping.ambienceSummary = ['Ambience', room?.label || target + ' (unavailable)',
        selected ? level[0].toUpperCase() + level.slice(1) : level + ' (unavailable)', themeLabel].join(' · ');
    }
    const readerActions = Object.entries(this.triggerConfig?.nfc?.locations ?? {})
      .filter(([, cfg]) => typeof cfg.learner_action === 'string')
      .map(([reader, cfg]) => ({ reader, action: cfg.learner_action }));
    return {
      status: 'admin',
      admin: {
        ...row,
        state: kind === 'content' ? 'mapped' : kind,
        revision: this.tags.revisionFor(uid),
        mapping,
        note: tag.note,
        people,
        readerActions,
        ...(editable && context.canMap && this.ambienceOptions ? { ambienceRooms: await this.#rooms() } : {}),
        history: this.nfcUsage?.usageFor(uid)?.events ?? [],
        canMap: editable && !!context.canMap,
        canRemove: editable && kind !== 'unmapped' && !!context.canRemove,
      },
    };
  }

  async handle(context, command, { physicalScan = false } = {}) {
    if (!context?.canRead || context.householdId !== this.householdId) fail(403);
    const { op, uid, revision, contentId, personId, trigger } = normalizeCommand(command);
    if (!uid) {
      await this.#enrichList();
      const people = this.#people();
      const tags = this.tags.listNfcTags().map((tag) => this.#row(tag, people));
      tags.sort(
        (a, b) =>
          (b.lastUsedAtMs ?? -1) - (a.lastUsedAtMs ?? -1) ||
          a.title.localeCompare(b.title) ||
          a.uid.localeCompare(b.uid),
      );
      return { status: 'listed', tags, canMap: !!context.canMap, canRemove: !!context.canRemove };
    }
    if (!(physicalScan && op === 'read') && !this.acceptsUid(uid)) fail();
    if (op === 'read') return this.#detail(uid, context);
    if (!(op === 'map' ? context.canMap : context.canRemove)) fail(403);
    if (personId && !this.#people().some((p) => p.id === personId)) fail();
    if (trigger?.target && this.targetAllowed(trigger.target) !== true) fail();
    if (trigger?.action === 'ambience') {
      const room = (await this.#rooms()).find(room => room.id === trigger.target);
      const level = room?.levels.find(level => level.id === trigger.level);
      if (!level || (trigger.theme ? !level.themes.some(theme => theme.id === trigger.theme) : level.automatic === false)) fail();
    }
    if (trigger?.endpoint && !Object.hasOwn(this.triggerConfig?.endpoints ?? {}, trigger.endpoint)) fail();
    try {
      if (op === 'remove') {
        await this.tags.removeNfcContent(uid, {
          revision,
          scannedAt: new Date().toLocaleString('sv-SE', { hour12: false }),
        });
      } else {
        const assignment = trigger
          ? { kind: 'action', trigger }
          : personId
            ? { kind: 'person', personId }
            : { kind: 'content', contentId };
        await this.tags.replaceAssignment(uid, assignment, { revision });
      }
    } catch (error) {
      if (error.code === 'STALE_REVISION') fail(409);
      if (error.code === 'STICKER_TAG') fail(403);
      if (['BAD_CONTENT', 'UNKNOWN_TAG'].includes(error.code)) fail();
      throw error;
    }
    return this.#detail(uid, context);
  }
}
