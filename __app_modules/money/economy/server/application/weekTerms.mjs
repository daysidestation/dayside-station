import { weekWindowFor } from '../../../../learning/school/server/study-calendar.mjs';
import { studyDayForInstant, studyDayWindowForDate } from '../../../../learning/school/server/domain-study-day.mjs';
import { defaultDraw } from '../../portable/gemPrizes.mjs';
import { previewSilverRate } from '../domain/market/prices.mjs';

function mondayStart(day, calendar) {
  const window = studyDayWindowForDate(day, calendar);
  if (!window || weekWindowFor(day).from !== day) throw new Error('Week terms require a real Monday');
  return window.startAtMs;
}

/** Only dated, owner-approved rates opt a household into weekly snapshots. */
export function createWeekTerms({ household, store, earnRules, config, calendar, clock }) {
  const currentWeek = () => weekWindowFor(studyDayForInstant(clock().getTime(), calendar)).from;

  async function getWeekTerms(id, week, { persist = false } = {}) {
    if (!id || id !== household) throw new Error('Wrong household for week terms');
    const start = mondayStart(week, calendar);
    function checked(record) {
      if (record?.household !== id || record.week !== week || !Number.isInteger(record.revision)
          || record.rules?.revision !== record.revision || !Array.isArray(record.rules.rules)
          || !Number.isFinite(record.silverToGold) || record.silverToGold <= 0
          || !Array.isArray(record.convert) || record.convert.some(rule => rule?.from === 'silver'
            && rule.to === 'gold' && rule.rate !== record.silverToGold)) {
        throw new Error('Invalid stored week terms');
      }
      return record;
    }
    const saved = await store.read(week);
    if (saved !== null) return checked(saved);
    const catalog = config.catalog();
    const rates = catalog.week_terms?.approved_rates ?? [];
    if (!Array.isArray(rates)) throw new Error('Expected a list of approved weekly rates');
    let last = '';
    let silverToGold = null;
    for (const rate of rates) {
      mondayStart(rate.from, calendar);
      if (rate.from <= last || !Number.isFinite(rate.silverToGold) || rate.silverToGold <= 0) {
        throw new Error('Approved rates require successive Mondays and positive Silver rates');
      }
      last = rate.from;
      if (last <= week) silverToGold = rate.silverToGold;
    }
    if (silverToGold == null) return null;
    const rules = await earnRules.at(start);
    const policy = rules.gemLimits?.filter(p => p.from <= week).at(-1);
    const draw = policy?.draw ?? defaultDraw;
    const priced = rules.weeklyGoldFrom && week >= rules.weeklyGoldFrom;
    const terms = structuredClone({
      household, week, revision: rules.revision, rules, silverToGold,
      eligibility: { maxPerUser: policy?.maxPerUser ?? null, cooldownWeeks: policy?.cooldownWeeks ?? 0, requireTwo: policy?.requireTwo ?? false },
      prices: priced ? { ...draw.gold, Pearl: draw.pearlGold } : null,
      convert: catalog.week_close.convert.map(rule => rule?.from === 'silver' && rule.to === 'gold'
        ? { ...rule, rate: silverToGold } : rule),
    });
    if (!persist || catalog.mode !== 'live') return terms;
    if (week > currentWeek()) throw new Error('Cannot freeze a future study week');
    return checked(await store.createOnce(terms));
  }

  const forWeek = (week = currentWeek(), options) => getWeekTerms(household, week, options);
  return {
    getWeekTerms, forWeek,
    previewMigration: () => previewSilverRate(config.catalog()),
    async rulesFor(day, options) {
      const terms = await forWeek(day ? weekWindowFor(day).from : currentWeek(), options);
      return terms?.rules ?? earnRules.get();
    },
  };
}
