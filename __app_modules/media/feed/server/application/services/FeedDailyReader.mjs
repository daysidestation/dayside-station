import { effectiveFeedItemState, feedStateKey } from '../../domain/feedItem.mjs';
import { rankDailyStories } from './dailyStoryRanking.mjs';

const LIMIT = 12;

function readerItem(row, sourceType) {
  const categories = row.categories || [];
  return {
    ...row,
    origins: ['reader'],
    stateKey: row.stateKey || feedStateKey({ ...row, sourceType }),
    tags: categories.filter(tag => tag.includes('/label/')).map(tag => tag.split('/label/').pop()),
    published: new Date(row.publishedAt ?? row.published),
  };
}

function reference({ id, feedId, stateKey, published }) {
  return { id, feedId, stateKey, publishedAt: published.toISOString() };
}

function eligible(row, data, now, includeRead = false) {
  if (!row.id || !row.feedId || data.sourcePreferences?.['reader:' + row.feedId] === 'mute') return false;
  const item = { ...row, origins: ['reader'] };
  const published = new Date(item.publishedAt ?? item.published).getTime();
  if (!Number.isFinite(published) || published > now) return false;
  // Save and Restore keep older articles accessible outside the daily window.
  if (effectiveFeedItemState(item, null, now, data.sourcePreferences).isArchived) return false;
  const state = effectiveFeedItemState(item, data.items?.[item.stateKey], now, data.sourcePreferences);
  return !state.isArchived && (includeRead || !state.isRead);
}

export class FeedDailyReader {
  #pending = new Map();

  constructor({ readerGateway, readingList, sourceType, feedHistoryStore, dismissedItemsStore,
    feedContentService, feedStateService, feedReaderService, feedItemStateStore,
    decisionGateway, scheduler, clock, timezone, logger = console, timeoutMs = 3000 }) {
    this.reader = readerGateway;
    this.readingList = readingList;
    this.sourceType = sourceType;
    this.state = feedStateService;
    this.history = feedHistoryStore;
    this.dismissed = dismissedItemsStore;
    this.plugins = feedReaderService;
    this.content = feedContentService;
    this.store = feedItemStateStore;
    this.clock = clock;
    this.timezone = timezone;
    this.logger = logger;
    this.ranking = { decisionGateway, scheduler, logger, timeoutMs };
  }

  #date(username, now) {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: this.timezone(username) || undefined }).format(now);
  }

  remaining(username) {
    const data = this.store.load(username);
    const now = this.clock.now();
    if (data.daily?.date !== this.#date(username, now)) return 0;
    return data.daily.picks.filter(item => {
      if (data.items?.[item.stateKey]) return eligible(item, data, now);
      // The source may have marked it read outside this app since selection.
      const stored = this.history.findByStateKey(username, item.stateKey);
      return stored && eligible({ ...item, isRead: stored.isRead }, data, now);
    }).length;
  }

  getDaily(username) {
    const now = this.clock.now();
    const date = this.#date(username, now);
    const key = JSON.stringify([username, date]);
    if (!this.#pending.has(key)) {
      this.#pending.set(key, this.#select(username, date, now).finally(() => this.#pending.delete(key)));
    }
    return this.#pending.get(key);
  }

  async #restore(username, picks) {
    if (!picks.length) return [];
    let rows;
    try {
      rows = await this.reader.getItemsByIds(picks.map(p => p.id), username);
    } catch {
      this.logger.warn?.('feed.daily.lookup_failed', { count: picks.length });
      rows = [];
    }
    const byId = new Map(rows.map(row => [row.id, row]));
    return picks.map(pick => {
      const row = byId.get(pick.id) || this.state.find(username, pick.id);
      return row ? readerItem({ ...row, ...pick }, this.sourceType) : pick;
    });
  }

  async #recent(username, data, now) {
    const rows = new Map();
    const dismissed = this.dismissed?.load() || new Set();
    const add = items => {
      for (const row of items) {
        if (!row.title || !row.published) continue;
        const item = readerItem(row, this.sourceType);
        if (!data.items?.[item.stateKey] && dismissed.has(item.id)) continue;
        if (eligible(item, data, now)) rows.set(item.id, item);
      }
    };
    let continuation = null;
    for (let page = 0; page < 3; page++) {
      const result = await this.reader.getItems(this.readingList, username, { count: 100, continuation });
      add(result.items);
      if (!result.continuation || result.continuation === continuation) break;
      continuation = result.continuation;
    }
    // Busy feeds may crowd out even a whole week of quieter starred sources.
    const priority = Object.entries(data.sourcePreferences || {})
      .filter(([key, level]) => key.startsWith('reader:') && level === 'more')
      .map(([key]) => key.slice('reader:'.length))
      .filter(id => ![...rows.values()].some(row => row.feedId === id)).slice(0, 8);
    const results = await Promise.allSettled(priority.map(id => this.reader.getItems(id, username, { count: 20 })));
    for (const result of results) if (result.status === 'fulfilled') add(result.value.items);
    return [...rows.values()];
  }

  async #select(username, date, now) {
    let data = this.store.load(username);
    const today = data.daily?.date === date;
    const picks = today ? data.daily.picks : [];
    const existing = await this.#restore(username, picks);
    const selected = [...existing];
    if (picks.length < LIMIT) {
      let recent;
      try {
        recent = await this.#recent(username, data, now);
      } catch (error) {
        if (!picks.length) throw error;
        this.logger.warn?.('feed.daily.refresh_failed');
        recent = [];
      }
      const previous = new Set(today ? [] : data.daily?.picks.map(p => p.stateKey));
      const additions = await rankDailyStories(recent, existing, previous,
        data.sourcePreferences || {}, LIMIT - picks.length, this.ranking);
      if (additions.length) {
        // Keep network work outside the state write queue. Recheck after any
        // read or archive actions that landed while the gateway was working.
        data = await this.store.update(username, current => {
          if (current.daily?.date > date) return current;
          const valid = additions.filter(row => eligible(row, current, now));
          if (valid.length) {
            selected.push(...valid);
            current.daily = {
              date, picks: [...picks, ...valid.map(reference)], leadId: picks[0]?.id || valid[0].id,
            };
          }
          return current;
        });
      }
    }
    // Record upstream reads so the local badge agrees even after restart.
    const available = selected.filter(row => row.title && eligible(row, data, now, true));
    for (const row of available) row.iconUrl ||= this.content.resolveIconPath(row.feedUrl || row.link, row.link);
    this.plugins.enrich(available);
    const items = this.state.enrich(username, available, 'reader')
      .filter(row => !row.isRead && !row.state.isArchived);
    return { items, total: items.length, nextCursor: null, daily: { date, limit: LIMIT, leadId: selected[0]?.id || null } };
  }
}
