import { weekWindowFor } from '../../../../learning/school/server/study-calendar.mjs';
import { studyDayForInstant, studyDayWindowForDate } from '../../../../learning/school/server/domain-study-day.mjs';
import { defaultDraw } from '../../portable/gemPrizes.mjs';
import { weeklyDraw, drawForWeek } from './weeklyDraw.mjs';
import { previewSilverRate } from '../domain/market/prices.mjs';

function mondayStart(day, calendar) {
  const window = studyDayWindowForDate(day, calendar);
  if (!window || weekWindowFor(day).from !== day) throw new Error('Week terms require a real Monday');
  return window.startAtMs;
}

/** Only dated, owner-approved rates opt a household into weekly snapshots. */
export function createWeekTerms({ household, store, drawStore, earnRules, config, calendar, clock }) {
  const currentWeek = () => weekWindowFor(studyDayForInstant(clock().getTime(), calendar)).from;

  // Resolve the local Sunday cutoff independently of the Monday UTC offset.
  const priorWeek = week => new Date(Date.parse(week) - 7 * 86400000).toISOString().slice(0, 10);
  const closeMs = week => {
    const sunday = new Date(Date.parse(week) + 6 * 86400000).toISOString().slice(0, 10);
    return studyDayWindowForDate(sunday, { ...calendar, boundaryHour: 0 }).endAtMs - 30 * 60000;
  };
  function dueWeek() {
    const week = currentWeek();
    return clock().getTime() >= closeMs(week) ? week : priorWeek(week);
  }

  async function getWeekTerms(id, week, { persist = false } = {}) {
    if (!id || id !== household) throw new Error('Wrong household for week terms');
    const start = mondayStart(week, calendar);
    function checked(record) {
      if (record?.household !== id || record.week !== week || !Number.isInteger(record.revision)
          || record.rules?.revision !== record.revision || !Array.isArray(record.rules.rules)
          || !Number.isFinite(record.silverToGold) || record.silverToGold <= 0) {
        throw new Error('Invalid stored week terms');
      }
      // WeekCloseService skips any rule whose currencies were used earlier.
      // Reject ambiguous Silver or Gold paths regardless of config order.
      const relevant = Array.isArray(record.convert) ? record.convert.filter(rule =>
        [rule?.from, rule?.to].some(currency => currency === 'silver' || currency === 'gold')) : [];
      const [conversion] = relevant;
      if (relevant.length !== 1 || conversion.from !== 'silver' || conversion.to !== 'gold'
          || conversion.rate !== record.silverToGold) {
        throw new Error('Weekly terms require exactly one unambiguous Silver to Gold conversion');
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
    checked(terms);
    const publish = persist && catalog.mode === 'live';
    if (publish && week > currentWeek()) throw new Error('Cannot freeze a future study week');
    // A concurrent payout may still be using the policy from before approval.
    // Publish the selection first, even if the approved policy uses all slots.
    terms.draw = await drawForWeek({ household, week, rules, store: drawStore, persist: publish, approved: true });
    return publish ? checked(await store.createOnce(terms)) : terms;
  }

  const forWeek = (week = currentWeek(), options) => getWeekTerms(household, week, options);
  return {
    getWeekTerms, forWeek, closeMs, dueWeek, currentWeek,
    previewMigration: () => previewSilverRate(config.catalog()),
    async earningsFor(week, { persist = false } = {}) {
      const terms = await forWeek(week, { persist });
      if (terms) return { rules: terms.rules, draw: weeklyDraw(terms) };
      const rules = await earnRules.get(week);
      const publish = persist && config.catalog().mode === 'live';
      if (publish && week > currentWeek()) throw new Error('Cannot freeze a future study week');
      const draw = await drawForWeek({ household, week, rules, store: drawStore, persist: publish });
      return { rules, draw };
    },
    async rulesFor(day, options) {
      const week = day ? weekWindowFor(day).from : currentWeek();
      const terms = await forWeek(week, options);
      return terms?.rules ?? earnRules.get(week);
    },
  };
}
