// __backend/src/1_adapters/feed/sources/HealthFeedAdapter.mjs
/**
 * HealthFeedAdapter
 *
 * Reads user health/lifelog data and normalizes to FeedItem shape.
 *
 * @module adapters/feed/sources/HealthFeedAdapter
 */

import { IFeedSourceAdapter, CONTENT_TYPES } from "../../application/ports/IFeedSourceAdapter.mjs";

// The health record stores body mass in pounds. A household may read kilograms.
const KG_PER_LB = 0.45359237;
const inUnit = (pounds, unit) => (unit === 'kg' ? Math.round(pounds * KG_PER_LB * 10) / 10 : pounds);
const unitWord = (unit) => (unit === 'kg' ? 'kg' : 'lbs');

export class HealthFeedAdapter extends IFeedSourceAdapter {
  #loadLifelog;
  #logger;
  #massUnit;

  /** @param {{ loadLifelog: Function, massUnit?: () => string, logger?: object }} config - massUnit gives the household's unit, 'kg' or 'lb' */
  constructor({ loadLifelog, massUnit = () => 'lb', logger = console }) {
    super();
    if (typeof loadLifelog !== 'function') throw new Error('HealthFeedAdapter requires loadLifelog');
    this.#loadLifelog = loadLifelog;
    this.#massUnit = () => (String(massUnit?.() ?? '').toLowerCase() === 'kg' ? 'kg' : 'lb');
    this.#logger = logger;
  }

  get sourceType() { return 'health'; }
  get provides() { return [CONTENT_TYPES.HEALTH]; }

  async fetchItems(query, username) {
    try {
      const today = new Date().toISOString().split('T')[0];
      const data = this.#loadLifelog(username, 'health');
      if (!data) return [];

      const dayData = data[today] || Object.values(data).pop();
      if (!dayData) return [];

      return [{
        id: `health:${today}`,
        tier: query.tier || 'compass',
        source: 'health',
        title: 'Daily Health',
        body: this.#formatSummary(dayData),
        image: null,
        link: null,
        timestamp: new Date().toISOString(),
        priority: query.priority || 15,
        // `weightText` is the weight as the household reads it; `weight` stays as stored.
        meta: { ...dayData, ...(dayData.weight?.lbs ? { weightText: this.#weightText(dayData.weight.lbs) } : {}), sourceName: 'Health', sourceIcon: null },
      }];
    } catch (err) {
      this.#logger.warn?.('health.adapter.error', { error: err.message });
      return [];
    }
  }

  async getDetail(localId, meta, _username) {
    const items = [];
    if (meta.weight?.lbs) items.push({ label: 'Weight', value: this.#weightText(meta.weight.lbs) });
    if (meta.weight?.trend != null) items.push({ label: 'Trend', value: this.#trendText(meta.weight.trend) });
    if (meta.steps) items.push({ label: 'Steps', value: meta.steps.toLocaleString() });
    if (meta.nutrition?.calories) items.push({ label: 'Calories', value: String(meta.nutrition.calories) });
    if (meta.nutrition?.protein) items.push({ label: 'Protein', value: `${meta.nutrition.protein}g` });
    if (items.length === 0) return null;
    return { sections: [{ type: 'stats', data: { items } }] };
  }

  #weightText(pounds) {
    const unit = this.#massUnit();
    return `${inUnit(pounds, unit)} ${unitWord(unit)}`;
  }

  #trendText(pounds) {
    const value = inUnit(pounds, this.#massUnit());
    return `${value > 0 ? '+' : ''}${value}`;
  }

  #formatSummary(data) {
    const parts = [];
    if (data.weight?.lbs) parts.push(this.#weightText(data.weight.lbs));
    if (data.weight?.trend != null) parts.push(`${this.#trendText(data.weight.trend)} trend`);
    if (data.steps) parts.push(`${data.steps} steps`);
    if (data.nutrition?.calories) parts.push(`${data.nutrition.calories} cal`);
    if (data.nutrition?.protein) parts.push(`${data.nutrition.protein}g protein`);
    return parts.join(' \u00b7 ') || 'No data';
  }
}
