import { fingerprint } from '#system/utils/canonicalJson.mjs';
import { getCurrentDate } from '#system/utils/time.mjs';
import { isWatchComplete } from '#shared/contracts/media/watchCompletion.mjs';
import { localDay } from '#shared/calendar/seasonCalendar.mjs';
import { isShownNow } from '../../domain/services/ListVisibility.mjs';
import { applyCascade } from '../../domain/utils/listConfigCodec.mjs';
import { extractContentId, extractActionName } from '../../domain/utils/listItemInput.mjs';
import {
  compareWatchlistItems, listItemMatchesDay, shouldSkipListPlayback, watchlistPriority,
} from '../../domain/services/ListPlaybackPolicy.mjs';

const PAGE_SIZE = 50;
const MAX_VISITS = 128;
const MAX_DEPTH = 4;
const validName = name => typeof name === 'string' && /^[\w-]+$/.test(name);
const visible = (item, ctx) => !item?.disabled && item?.active !== false && isShownNow(item, ctx);
const allowed = async (access, id) => typeof id === 'string'
  && /^[\w-]+:(?!\/\/).+/.test(id) && !/^(?:https?|data|javascript|file|blob):/i.test(id)
  && (!access.canAccess || await access.canAccess(id));

function listRows(list, ctx) {
  return applyCascade(list).sections.filter(s => visible(s, ctx))
    .flatMap(s => s.items.filter(item => visible(item, ctx)));
}

function date(value) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value;
}

function restrictions(row, parent, ctx) {
  const start = date(row.waitUntil ?? row.wait_until);
  const end = date(row.skipAfter ?? row.skip_after);
  return {
    waitUntil: !start || parent.waitUntil > start ? parent.waitUntil : start,
    skipAfter: !end || parent.skipAfter < end ? parent.skipAfter : end,
    hold: !!(parent.hold || row.hold || !listItemMatchesDay(row, ctx.day)),
    watched: !!(parent.watched || row.watched),
    priority: row.priority ?? parent.priority,
  };
}

function actionsFor(item, capabilities) {
  const actions = [];
  const data = item.content?.data;
  if (Array.isArray(data) && data.some(line => line?.text)) actions.push('read');
  if (item.metadata?.playbackAvailable !== false && capabilities.includes('playable')) {
    if (['video', 'dash_video', 'hls_video'].includes(item.mediaType)) actions.push('watch');
    if (item.mediaType === 'audio') actions.push('listen');
  }
  return actions;
}

const digest = value => fingerprint(value).slice(0, 24);

// The cursor stores only a traversal path and counts. Recheck access on every
// page and invalidate paths when the configured source or household day changes.
function continuation(cursor, revision) {
  if (cursor == null) return { path: [], offset: 0, completed: 0 };
  if (typeof cursor === 'string' && /^[a-f0-9]{24}(?:\.\d{1,8}){3,7}$/.test(cursor)) {
    const [tag, ...values] = cursor.split('.');
    const [offset, completed, ...path] = values.map(Number);
    if (completed <= offset && tag === digest([revision, ...values])) {
      return { path, offset, completed };
    }
  }
  throw Object.assign(new Error('Invalid Study cursor'), { status: 400 });
}

function pick(lessons, paced, ctx) {
  const eligible = lessons.filter(item => item.available && !item.complete && !item.hold
    && !(item.waitUntil > ctx.today) && !shouldSkipListPlayback(item, ctx));
  if (!paced) return eligible.find(item => item.seconds || item.percent) ?? eligible[0] ?? null;
  const candidates = eligible.map(item => ({
    item,
    metadata: {
      priority: watchlistPriority({ priority: item.priority, skip_after: item.skipAfter }, item, ctx.nowMs),
      percent: item.percent,
    },
  }));
  return candidates.sort(compareWatchlistItems)[0]?.item ?? null;
}

export class StudyCatalog {
  constructor({ lists, contentCatalog, memory, now = () => new Date(), timeZone = 'America/Los_Angeles' }) {
    this.lists = lists;
    this.gateway = contentCatalog;
    this.memory = memory;
    this.now = now;
    this.timeZone = timeZone;
  }

  #context(household, access) {
    const now = this.now();
    const today = getCurrentDate(this.timeZone, now);
    return {
      now, nowMs: now.getTime(), today, timeZone: this.timeZone,
      day: localDay(now, this.timeZone).weekday, household, access,
    };
  }

  async #sources(ctx, requested) {
    const { household, access } = ctx;
    if (!access?.owner || !household || access.householdId !== household) return [];
    ctx.summaries ??= await this.lists.listByType('watchlists', household);
    ctx.scriptures ??= new Set((await this.lists.studyLists(household)).map(s => s.name));
    const result = [];
    for (const { name } of ctx.summaries.lists) {
      if ((requested && name !== requested) || !validName(name) || !await allowed(access, 'watchlist:' + name)) continue;
      const list = await this.lists.getList('watchlists', name, household);
      const meta = list.metadata ?? {};
      if (!visible(meta, ctx) || meta.study === false || meta.presentation === 'standard') continue;
      const scripture = ctx.scriptures.has(name);
      if (!scripture && meta.presentation === 'scripture') continue;
      const rows = listRows(list, ctx);
      const paced = scripture || rows.some(r => r.waitUntil || r.skipAfter || r.wait_until || r.skip_after || r.days);
      const source = { name, title: list.title || name, kind: scripture ? 'scripture' : 'media', paced };
      result.push({ source, rows, meta });
    }
    return result;
  }

  async index(household, access) {
    return (await this.#sources(this.#context(household, access))).map(entry => entry.source);
  }

  // A course can have dozens of episodes in one progress file. Share each
  // partition read for the request, including simultaneous sibling lookups.
  async #progress(ctx, ref, item) {
    const canonical = item.id;
    const sourceWide = !ctx.meta.namespace && this.gateway.usesSourceProgress?.(ref) && this.memory.listSourceProgress;
    const identity = this.gateway.progressIdentity?.(ref) ?? ref.source;
    const namespace = sourceWide ? 'source:' + identity : ctx.meta.namespace || item.storagePath
      || await this.gateway.progressNamespace(ref, canonical) || identity;
    if (!sourceWide && !this.memory.listProgress) return this.memory.findProgress(canonical, namespace);
    if (!ctx.progress.has(namespace)) {
      const read = sourceWide ? this.memory.listSourceProgress(identity) : this.memory.listProgress(namespace);
      ctx.progress.set(namespace, Promise.resolve(read).then(rows => new Map(rows.map(r => [r.contentId, r]))));
    }
    return (await ctx.progress.get(namespace)).get(canonical);
  }

  async #resolve(row, ctx, ancestors, rules, path) {
    const id = extractContentId(row) || row.id;
    if (!visible(row, ctx) || !visible(row.metadata, ctx) || ancestors.has(id) || !await allowed(ctx.access, id)) return null;
    if (id.startsWith('watchlist:')) {
      const name = id.slice(10);
      if (!validName(name)) return null;
      const [nested] = await this.#sources(ctx, name);
      return nested && { id, children: nested.rows };
    }
    const ref = this.gateway.resolve(id);
    if (!ref) return null;
    const action = extractActionName(row).toLowerCase();
    const viewerContext = { viewer: ctx.access.viewer };
    const supplied = path.length > 1 && row.id === id && (row.mediaUrl || row.itemType === 'container');
    const item = supplied ? row : ['list', 'queue'].includes(action) ? null
      : await this.gateway.getItem(ref, null, viewerContext);
    const canonical = item?.id ?? id;
    if (ancestors.has(canonical) || !await allowed(ctx.access, canonical)
      || !visible(item, ctx) || !visible(item?.metadata, ctx)) return null;
    const capabilities = item ? this.gateway.capabilities(item, ref) : [];
    if (action === 'list' || action === 'queue' || item?.itemType === 'container'
      || capabilities.includes('listable') || Array.isArray(item?.items)) {
      if (path.length > MAX_DEPTH) return null;
      const embedded = item?.items ?? item?.children;
      const children = embedded?.length ? embedded : await this.gateway.getList(ref, null, viewerContext);
      if (!visible(children, ctx) || !visible(children?.metadata, ctx)) return null;
      return { id: canonical, children: Array.isArray(children) ? children : children?.items ?? children?.children ?? [] };
    }
    if (!item) return null;
    const state = await this.#progress(ctx, ref, item);
    const seconds = state?.playhead ?? (ctx.meta.namespace ? 0 : item.resumePosition || 0);
    const duration = item.duration || state?.duration || 0;
    const percent = state?.percent ?? (duration ? Math.round(seconds * 100 / duration) : 0);
    const actions = item.available === false ? [] : actionsFor(item, capabilities);
    return {
      lesson: {
        uid: row.uid && path.length === 1 ? row.uid : digest([ctx.name, path, canonical]),
        title: item.title || row.label || row.title || 'Lesson', listId: ctx.name,
        ...(item.metadata?.contentFormat === 'readalong' && { format: 'readalong' }),
        contentId: canonical, actions, available: actions.length > 0, seconds, duration, percent,
        complete: rules.watched || !!state?.skipped || !!state?.completedAt || isWatchComplete({ percent }),
        lastPlayed: state?.lastPlayed ?? null, waitUntil: rules.waitUntil, skipAfter: rules.skipAfter,
        hold: rules.hold, priority: rules.priority,
      },
    };
  }

  // Resolve siblings in order, four at a time. Charge containers and failed
  // lookups against the same budget so a sparse tree cannot fan out indefinitely.
  async *#walk(rows, ctx, ancestors, parent, prefix, start) {
    for (let i = start[0] ?? 0; i < rows.length;) {
      if (!ctx.remaining) {
        yield { path: [...prefix, i] };
        return;
      }
      const batch = rows.slice(i, i + Math.min(4, ctx.remaining));
      ctx.remaining -= batch.length;
      const entries = await Promise.all(batch.map(async (row, j) => {
        const path = [...prefix, i + j];
        try {
          const rules = restrictions(row, parent, ctx);
          return { path, rules, result: await this.#resolve(row, ctx, ancestors, rules, path) };
        } catch {
          // A missing or denied child must never expose its id or provider error.
          return { path, result: null };
        }
      }));
      for (const { result, path, rules } of entries) {
        if (result?.lesson) yield { path, lesson: result.lesson };
        if (result?.children && path.length <= MAX_DEPTH) {
          const visited = new Set(ancestors).add(result.id);
          const resume = path.at(-1) === start[0] ? start.slice(1) : [];
          yield* this.#walk(result.children, ctx, visited, rules, path, resume);
        }
      }
      i += batch.length;
    }
  }

  async page(name, household, access, { cursor } = {}) {
    if (!validName(name)) return null;
    const ctx = this.#context(household, access);
    const [entry] = await this.#sources(ctx, name);
    if (entry?.source.kind !== 'media') return null;
    const { source, rows, meta } = entry;
    const revision = digest([household, access.owner, ctx.today, name, meta, rows]);
    const start = continuation(cursor, revision);
    Object.assign(ctx, { name, meta, remaining: MAX_VISITS, progress: new Map() });
    const lessons = [];
    let resume;
    let exhausted = true;
    for await (const { path, lesson } of this.#walk(rows, ctx, new Set(['watchlist:' + name]), {}, [], start.path)) {
      if (lessons.length === PAGE_SIZE || !lesson) resume ??= path;
      if (!lesson || lessons.length >= 2 * PAGE_SIZE) {
        exhausted = false;
        break;
      }
      lessons.push(lesson);
    }
    const items = lessons.slice(0, PAGE_SIZE);
    const finite = exhausted && !meta.pool && !meta.continuous;
    const count = entries => start.completed + entries.filter(item => item.complete).length;
    let nextCursor = null;
    if (resume) {
      const values = [start.offset + items.length, count(items), ...resume].map(String);
      nextCursor = [digest([revision, ...values]), ...values].join('.');
    }
    return {
      source, items, today: ctx.today, next: pick(lessons, source.paced, ctx), cursor: nextCursor,
      total: finite ? start.offset + lessons.length : null, completed: finite ? count(lessons) : null,
    };
  }
}
