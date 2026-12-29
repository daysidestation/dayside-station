import { ConflictError, NotFoundError, ValidationError } from '#apps/common/errors/SemanticErrors.mjs';
import { getCurrentDate } from '#system/utils/time.mjs';
import { normalizeListConfig, applyCascade, isPlainObject } from '../../domain/utils/listConfigCodec.mjs';
import { compareScheduled, shouldSkipListPlayback } from '../../domain/services/ListPlaybackPolicy.mjs';
import { isShownNow } from '../../domain/services/ListVisibility.mjs';

const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value);
const validDate = value =>
  typeof value === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const chapters = /^(?:scriptures:|readalong:scripture\/)(\d+)$/;

function normalize(raw, name) {
  const sections = Array.isArray(raw) ? [{ items: raw }] : (raw?.sections ?? [raw]);
  if (
    !Array.isArray(sections) ||
    (raw?.sections && raw?.items) ||
    sections.some(section => !Array.isArray(section?.items) || !section.items.every(isPlainObject))
  ) {
    throw new ValidationError('Provide items or sections containing lists of items.');
  }
  if (raw?.metadata != null && !isPlainObject(raw.metadata))
    throw new ValidationError('Metadata must be a mapping.');
  if (raw?.title != null && typeof raw.title !== 'string') throw new ValidationError('Title must be text.');
  try {
    return applyCascade(normalizeListConfig(raw, name));
  } catch {
    throw new ValidationError('Check watchlist item labels and inputs.');
  }
}

async function inspect(list, reader, available) {
  const errors = [];
  const { versions, translationStrategy, presentation, namespace } = list.metadata;
  if (!['rotation', 'fallback', undefined].includes(translationStrategy))
    errors.push('Choose rotation or fallback.');
  if (!['auto', 'standard', 'scripture', undefined].includes(presentation)) errors.push('Unknown presentation.');
  if (versions != null && !isPlainObject(versions)) errors.push('Versions must be a mapping.');
  for (const [volume, order] of Object.entries(versions || {})) {
    if (!Array.isArray(order) || !order.length || !order.every(validId) || new Set(order).size !== order.length) {
      errors.push('Provide a nonempty ordered list of distinct editions for ' + volume + '.');
      continue;
    }
    for (const edition of order) {
      if (!Object.hasOwn(available, volume) || !available[volume].includes(edition)) {
        errors.push('Unknown edition ' + edition + ' for ' + volume + '.');
      }
    }
  }
  const seen = new Set();
  const rows = [];
  let reason = validId(namespace) ? '' : 'Scripture schedules need a progress namespace.';
  for (const [sectionIndex, section] of list.sections.entries()) {
    for (const [itemIndex, item] of section.items.entries()) {
      const { uid, wait_until: start, skip_after: end } = item;
      const label = validId(uid) ? uid : 'item ' + (rows.length + 1);
      if (validId(uid) && seen.has(uid)) errors.push('Duplicate UID ' + uid + '.');
      if (uid) seen.add(uid);
      if ((start != null || end != null) && !validId(uid))
        errors.push('Missing or invalid UID for ' + label + '.');
      if (
        (start != null && !validDate(start)) ||
        (end != null && !validDate(end)) ||
        (start && end && start > end)
      ) {
        errors.push('Invalid start or end date for ' + label + '. Use YYYY-MM-DD.');
      }
      if (item.hold != null && typeof item.hold !== 'boolean')
        errors.push('Hold must be true or false for ' + label + '.');
      if (typeof (item.label ?? item.title ?? '') !== 'string') errors.push('Check the title for ' + label + '.');
      const verseId = item.play?.contentId?.match?.(chapters)?.[1];
      const volume = verseId && (await reader?.scriptureVolume(verseId));
      if (!volume || !start || !end || !validId(uid))
        reason ||= 'Every reading needs a scripture chapter, UID and date window.';
      else if (
        !Array.isArray(versions?.[volume]) ||
        !versions[volume].length ||
        !versions[volume].every(validId)
      ) {
        reason ||= 'Configure a translation for ' + volume + '.';
        if (versions || validId(namespace)) errors.push('Missing editions for ' + volume + '.');
      }
      rows.push({ item, section, sectionIndex, itemIndex, verseId, volume });
    }
  }
  if (!rows.length) reason ||= 'Add a reading to start a schedule.';
  if (errors.some(e => !e.startsWith('Unknown edition '))) reason ||= errors[0];
  if (presentation === 'scripture' && reason) errors.push(reason);
  return { errors, rows, reason };
}

function projectHeader(list, name) {
  const { namespace, versions, translationStrategy = 'rotation', presentation = 'auto' } = list.metadata;
  return { name, title: list.title, namespace, versions: versions || {}, translationStrategy, presentation };
}

export class WatchlistSchedule {
  constructor({ listStore, readalongAdapter, timeZone, now = () => new Date() }) {
    this.store = listStore;
    this.reader = readalongAdapter;
    this.timeZone = timeZone;
    this.now = now;
  }

  visibleInStudy(list) {
    const meta = list.metadata ?? {};
    return meta.study !== false && meta.active !== false && meta.presentation !== 'standard'
      && isShownNow(meta, { now: this.now(), timeZone: this.timeZone || 'UTC' });
  }

  async studyLists(householdId) {
    const available = this.reader?.availableScriptureVersions() || {};
    const lists = [];
    for (const { name, metadata } of this.store.listByType('watchlists', householdId)) {
      if (!validId(name) || !metadata?.versions || metadata.presentation === 'standard') continue;
      const current = this.store.getList('watchlists', name, householdId);
      if (!current) continue;
      const list = applyCascade(current);
      if (this.visibleInStudy(list) && !(await inspect(list, this.reader, available)).reason) lists.push(projectHeader(list, name));
    }
    return lists;
  }

  async studySchedule(name, householdId, { medium = 'read' } = {}) {
    const { schedule, revision } = await this.document(name, householdId, null, false, medium, true);
    if (!schedule.eligible || schedule.presentation === 'standard')
      throw new NotFoundError('Study watchlist', name);
    return { ...schedule, revision };
  }

  async document(name, householdId, draft, save = false, medium = 'listen', forStudy = false) {
    if ((save || draft != null) && (!isPlainObject(draft) || typeof draft.revision !== 'string')) {
      throw new ValidationError('Provide a watchlist draft and its revision.');
    }
    const original = this.store.readWatchlist(name, householdId);
    if (draft && draft.revision !== original.revision)
      throw new ConflictError('This watchlist changed. Reload it before saving.');
    const yaml = draft ? draft.yaml : original.yaml;
    const list = normalize(this.store.parseWatchlist(yaml), name);
    if (forStudy && !this.visibleInStudy(list)) throw new NotFoundError('Study watchlist', name);
    const available = this.reader?.availableScriptureVersions() || {};
    const inspection = await inspect(list, this.reader, available);
    if (draft) {
      const base = normalize(this.store.parseWatchlist(original.yaml), name);
      if (list.metadata.namespace !== base.metadata.namespace)
        throw new ValidationError('The progress namespace cannot be changed.');
      // Preserve existing problems in legacy lists, but never add a new one.
      const oldErrors = (await inspect(base, this.reader, available)).errors;
      for (const issue of inspection.errors) {
        const index = oldErrors.indexOf(issue);
        if (index === -1) throw new ValidationError(issue);
        oldErrors.splice(index, 1);
      }
    }
    const timezone = this.timeZone || 'America/Los_Angeles';
    const today = draft?.date || getCurrentDate(timezone, this.now());
    if (!validDate(today)) throw new ValidationError('Use YYYY-MM-DD for the preview date.');
    const schedule = {
      ...projectHeader(list, name),
      availableVersions: available,
      today,
      eligible: !inspection.reason,
      reason: inspection.reason,
      items: [],
      queue: [],
    };
    if (schedule.eligible) await this.populate(schedule, inspection.rows, medium);
    const document = save
      ? this.store.saveWatchlist(name, householdId, draft)
      : { yaml, revision: original.revision };
    return { ...document, schedule };
  }

  async populate(schedule, rows, medium) {
    const { today, namespace, versions, translationStrategy } = schedule;
    const cache = new Map();
    const visibility = { now: new Date(today + 'T12:00:00Z'), timeZone: 'UTC' };
    for (const { item, section, sectionIndex, itemIndex, verseId, volume } of rows) {
      const ctx = await this.reader.resolveVersionContext('scripture/' + verseId, {
        versions,
        namespace,
        medium,
        translationStrategy,
        cache,
      });
      const inheritedHold =
        item.active === false || !isShownNow(section, visibility) || !isShownNow(item, visibility);
      const hold = !!item.hold || inheritedHold;
      const { uid, wait_until: waitUntil, skip_after: skipAfter } = item;
      const complete = ctx.versionState === 'complete';
      const status = hold
        ? 'held'
        : complete
          ? 'complete'
          : waitUntil > today
            ? 'future'
            : ctx.versionState === 'unavailable'
              ? 'unavailable'
              : skipAfter < today
                ? 'missed'
                : 'current';
      schedule.items.push({
        uid,
        title: item.label || item.title || item.play.contentId,
        sectionIndex,
        itemIndex,
        waitUntil,
        skipAfter,
        hold,
        inheritedHold,
        volume,
        verseId,
        editions: ctx.editions,
        version: ctx.selectedVersion,
        contentId: ctx.contentIdOverride,
        percent: ctx.percent,
        complete,
        versionState: ctx.versionState,
        status,
        index: schedule.items.length,
        rank: null,
      });
    }
    const queue = schedule.items
      .filter(item => !shouldSkipListPlayback(item, { today }))
      .sort((a, b) => compareScheduled(a, b, today));
    const seen = new Set();
    for (const reading of queue) {
      if (seen.has(reading.contentId)) continue;
      seen.add(reading.contentId);
      reading.rank = schedule.queue.push(reading.uid);
    }
    const due = new Map(
      schedule.items.filter(item => item.waitUntil <= today && !item.hold).map(item => [item.verseId, item]),
    );
    schedule.progress = { total: due.size, complete: [...due.values()].filter(item => item.complete).length };
  }
}
