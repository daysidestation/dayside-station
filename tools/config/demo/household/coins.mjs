/**
 * The household coin economy: chores and lessons pay silver, silver becomes
 * gold on Sunday, and the store, gifts, savings and a shared pool take it from
 * there. Every entry goes through the market's own ledger and services.
 *
 * The journal only ever grows: each run adds the moments since the last one and
 * leaves everyone else's entries alone. A moment's choices and ids depend on
 * the seed, the day and the moment, so several runs through a day write what
 * one evening run would. A running server keeps the ledger in memory; it shows
 * new entries after its ledger's `invalidate()`, or a restart.
 */
import path from 'node:path';
import { YamlEarnRulesStore } from '../../../../__app_modules/money/economy/server/adapters/persistence/YamlEarnRulesStore.mjs';
import { YamlMarketStore } from '../../../../__app_modules/money/economy/server/adapters/persistence/YamlMarketStore.mjs';
import { MarketCalendar } from '../../../../__app_modules/money/economy/server/adapters/market/MarketCalendar.mjs';
import { MarketFacts } from '../../../../__app_modules/money/economy/server/adapters/market/MarketFacts.mjs';
import { EarnRulesService } from '../../../../__app_modules/money/economy/server/application/EarnRulesService.mjs';
import { MarketLedger } from '../../../../__app_modules/money/economy/server/application/market/MarketLedger.mjs';
import { MarketService } from '../../../../__app_modules/money/economy/server/application/market/MarketService.mjs';
import { MoneyService } from '../../../../__app_modules/money/economy/server/application/market/MoneyService.mjs';
import { SavingsService } from '../../../../__app_modules/money/economy/server/application/market/SavingsService.mjs';
import { resolveMarketConfig } from '../../../../__app_modules/money/economy/server/domain/market/config.mjs';
import { houseId, movementLines, walletId } from '../../../../__app_modules/money/economy/server/domain/market/journal.mjs';
import { makeRandom, pick, shiftDate } from '../random.mjs';
import { localStamp, localToIso } from '../localTime.mjs';
import { SEEDED, isSeeded, noLogger, readYaml, weekday, writeYaml } from './files.mjs';
import { HISTORY_DAYS } from '../script.mjs';
import { openWindow } from './progress.mjs';
import { EARNERS, PARENTS, PEOPLE, present } from './people.mjs';

const GOLD_PER_SILVER = 0.1;
const POOL_TARGET = 6; // three Sundays of two people giving one gold each
const POOLS = [
  ['Picnic fund', 'A proper picnic, with a blanket nobody has to share'],
  ['Kite fund', 'One large kite, and spare string'],
  ['Boat paint fund', 'A second coat for the dinghy'],
];

const MORNING_CHORES = ['Fed the cat', 'Made the bed', 'Emptied the dishwasher', 'Watered the porch plants', 'Took out the bins'];
const EVENING_CHORES = ['Set the table', 'Washed the pots', 'Swept the kitchen', 'Folded the towels', 'Raked the leaves', 'Tidied the bookshelf'];
const LITTLE_CHORES = ['Put the blocks away', 'Matched the socks', 'Wiped up the honey', 'Helped set the table'];

// Who earns what: weekday lessons, chances of a chore, and what coins turn into.
const HABITS = {
  [PEOPLE.giver]: { lessons: [['Finished the day\'s lessons', 3], ['Archery practice log', 1]], morning: 0.75, evening: 0.7 },
  [PEOPLE.saver]: { lessons: [['Finished the day\'s lessons', 2], ['Piano practice', 2]], morning: 0.7, evening: 0.6 },
  [PEOPLE.littlest]: { lessons: [], morning: 0, evening: 0.55 },
};

export function economyConfig({ parents }) {
  const everything = ['metered', 'unit', 'voucher', 'collective'];
  return {
    ledger: 'journal',
    // Automatic payouts are off: the demo's earnings are written by its seeder.
    mode: 'off',
    week_close: { convert: [{ from: 'silver', to: 'gold', rate: GOLD_PER_SILVER }] },
    market: {
      mode: 'live',
      parents,
      currencies: {
        silver: { precision: 0, display: { name: 'Silver', icon: 'coin-silver', rounding: 'floor' }, mint_by: ['payout'], spendable_on: everything },
        gold: { precision: 6, display: { name: 'Gold', icon: 'coin-gold', rounding: 'floor' }, mint_by: ['conversion'], spendable_on: [...everything, 'deposit'] },
      },
      price_sources: {
        'game-minute': { kind: 'fixed', value: 0.5, unit: 'silver/min' },
        'silver-to-gold': { kind: 'fixed', value: GOLD_PER_SILVER },
      },
      products: {
        'game-time': { kind: 'metered', label: 'Game time', consumers: ['arcade'], entitlement: { expires: { at: 'week-close' }, refund_unused: false } },
        treat: { kind: 'voucher', label: 'Treats', entitlement: { expires: { after: '4w' }, refund_unused: true } },
        outing: { kind: 'collective', label: 'Outings together' },
      },
      offers: {
        'game-time-20': { product: 'game-time', label: '20 minutes of game time', blurb: 'Good until Sunday night.', package: { minutes: 20 }, price: { silver: { source: 'game-minute' }, gold: { amount: 1 } }, policies: ['game-time-daily'] },
        'honey-toast': { product: 'treat', label: 'Honey toast', blurb: 'Two slices. Napkin required.', package: { uses: 1 }, price: { silver: { amount: 3 } } },
        'stay-up-late': { product: 'treat', label: 'Stay up 30 minutes late', blurb: 'Not on a school night.', package: { uses: 1 }, price: { silver: { amount: 12 }, gold: { amount: 1.2 } } },
        'pick-the-film': { product: 'treat', label: 'Pick the Friday film', blurb: 'No vetoes, no complaints.', package: { uses: 1 }, price: { silver: { amount: 15 }, gold: { amount: 1.5 } } },
        'new-paint-set': { product: 'treat', label: 'A new paint set', blurb: 'A grown-up buys it on the next shopping trip.', package: { uses: 1 }, price: { gold: { amount: 9 } } },
        'family-outing': { product: 'outing', label: 'A family outing', blurb: 'Paid for from a shared pool.', package: { uses: 1 }, price: { gold: { amount: POOL_TARGET } } },
      },
      policies: [{ id: 'game-time-daily', applies_to: { product: 'game-time' }, limits: [{ per: 'day', minutes: 40 }], message: 'That is enough game time for today.' }],
      transfers: { enabled: true, currencies: ['silver', 'gold'], limits: { per_transfer: { silver: 20, gold: 5 } }, parent_approval_over: { silver: 15, gold: 3 } },
      pools: { enabled: true, max_active_per_person: 2, default_spend_rule: 'unanimous', spend_rules: ['unanimous'] },
      deposit_offers: {
        'four-week-jar': {
          label: 'Four-week jar', currency: 'gold', term: '4w', amount: { min: 3, max: 50 },
          rate: { value: 0.02, period: 'week' }, accrual: { every: 'week', compound: true }, at_maturity: 'return-to-wallet',
          early_withdrawal: { mode: 'forbidden' },
        },
      },
    },
  };
}

const RULES = [
  { id: 'reading-daily', label: 'Reading, each day done', kind: 'section-day', match: { subject: 'english' }, reward: { silver: 1 } },
  { id: 'piano-daily', label: 'Piano, each day done', kind: 'section-day', match: { subject: 'arts' }, reward: { silver: 2 } },
  { id: 'full-day', label: 'Every lesson done today', kind: 'day-met', reward: { silver: 2 } },
  { id: 'full-week', label: 'Every school day done this week', kind: 'week-met', reward: { silver: 5 } },
  { id: 'rings', label: 'Workout rings', kind: 'ring-threshold', rate: { rings: 100, silver: 1 }, thresholds: [{ at: 500, reward: { silver: 2 } }] },
];

export async function seedCoins({ dataDir, today, now: clock, seed, timeZone, users, dryRun = false }) {
  const householdPath = (relative) => path.join(dataDir, 'household', relative);
  const configFile = householdPath('economy/config.yml');
  const parents = present(PARENTS, users);
  const earners = present(EARNERS, users);
  const existing = readYaml(configFile, null);
  const config = existing ?? economyConfig({ parents });
  const market = resolveMarketConfig(config.market);
  if (!market.valid) throw new Error(`economy config: ${JSON.stringify(market.errors)}`);

  const store = new YamlMarketStore({ baseDir: householdPath('apps/economy/market') });
  const window = openWindow('coins', { dataDir, today, now: clock, timeZone });
  const counts = { people: earners.length, days: 0, entries: 0, refused: 0 };
  for (let day = window.startDay; day <= window.today; day = shiftDate(day, 1)) counts.days += 1;
  if (dryRun) return counts;
  if (!existing) writeYaml(configFile, config);
  if (market.config.mode !== 'live') return counts; // a visitor switched the market off

  // One clock and one id counter, both set by the moment being written.
  let day = window.startDay;
  let now = 0;
  let moment = '';
  let serial = 0;
  const newId = (kind) => `${SEEDED}${kind}-${day}-${moment}-${serial += 1}`;
  const at = async (minute, name, act) => {
    if (!window.includes(day, minute)) return;
    now = Date.parse(localToIso(localStamp(day, minute), timeZone));
    moment = name;
    serial = 0;
    try {
      await act(makeRandom(`${seed}:coins:${day}:${name}`));
    } catch (error) {
      if (!error.code) throw error;
      counts.refused += 1; // the market said no, for instance after a visitor spent the coins
    }
  };
  const getConfig = () => market;
  const ledger = new MarketLedger({ store, getConfig, clock: () => now, newId: () => newId('txn'), logger: noLogger });
  const calendar = new MarketCalendar({ timezone: timeZone, getConfig });
  const facts = new MarketFacts({ ledger, calendar, logger: noLogger, switches: () => store.readState('switches') });
  const shop = new MarketService({ ledger, facts, calendar, logger: noLogger, newId });
  facts.bindMarket(shop);
  const money = new MoneyService({ ledger, market: shop, facts, logger: noLogger, newId });
  const savings = new SavingsService({ ledger, market: shop, facts, logger: noLogger, newId });

  const house = { kind: 'system', job: 'demo' };
  const self = (person) => ({ kind: 'self', person });
  const pay = (person, amount, note, authorizedBy) => ledger.post({
    type: 'payout', ref: `demo:payout:${person}:${day}:${note}`, note, authorizedBy,
    lines: [{ account: houseId('mint', 'silver'), delta: -amount }, { account: walletId(person, 'silver'), delta: amount, tranche: 'earned' }],
  });
  const has = (person, currency, amount) => shop.spendable(person, currency) >= amount;
  const buy = async (person, offer, currency) => {
    if (!config.market.offers?.[offer]) return;
    const quote = await shop.quote(person, offer, currency);
    if (quote.outcome !== 'allow' || !has(person, currency, quote.amount)) return;
    await shop.purchase({ person, quote, intentId: `demo:${day}:${offer}`, authorizedBy: self(person) });
  };

  async function closeWeek() {
    for (const person of earners) {
      const silver = shop.spendable(person, 'silver');
      if (silver <= 0) continue;
      const wallet = walletId(person, 'silver');
      const gold = silver * GOLD_PER_SILVER;
      await ledger.post({
        type: 'conversion', ref: `demo:week-close:${person}:${day}`, authorizedBy: house,
        lines: [
          ...movementLines({ from: wallet, to: houseId('mint', 'silver'), amount: silver, trancheBalances: ledger.tranches(wallet), order: market.config.tranches.spend_order, precision: 0 }),
          { account: houseId('mint', 'gold'), delta: -gold }, { account: walletId(person, 'gold'), delta: gold, tranche: 'earned' },
        ],
      });
    }
  }

  async function addToPool() {
    const savers = [PEOPLE.giver, PEOPLE.saver].filter((id) => earners.includes(id));
    if (savers.length < 2 || !config.market.offers?.['family-outing']) return;
    const mine = Object.values(money.pools()).filter((entry) => isSeeded(entry.id));
    const start = async (count) => {
      const [name, goal] = POOLS[count % POOLS.length];
      const created = await money.createPool({ creator: savers[0], name, goal, target: POOL_TARGET, currency: 'gold' });
      await money.joinPool(created.id, savers[1]);
      return created;
    };
    const open = mine.find((entry) => entry.state === 'open');
    const pool = open ?? await start(mine.length);
    for (const person of savers) {
      if (!has(person, 'gold', 1)) continue;
      await money.contribute({ poolId: pool.id, person, amount: 1, intentId: `demo:${day}`, authorizedBy: self(person) });
    }
    if (ledger.balance(`pool:${pool.id}:gold`) < POOL_TARGET) return;
    for (const person of savers) await money.approvePoolSpend(pool.id, person);
    const quote = await shop.quote(savers[0], 'family-outing', 'gold');
    await money.spendPool({ poolId: pool.id, offerId: 'family-outing', quote, authorizedBy: self(savers[0]) });
    await start(mine.length + (open ? 0 : 1)); // the next thing to save for
  }

  const { giver, saver, littlest } = PEOPLE;
  const here = (person) => earners.includes(person);
  for (; day <= window.today; day = shiftDate(day, 1)) {
    const which = weekday(day);
    const approver = (random) => ({ kind: 'parent', person: pick(random, parents) });

    if (!ledger.findByRef('demo:reserve')) {
      await at(420, 'reserve', () => ledger.post({ type: 'reserve-fund', ref: 'demo:reserve', note: 'Set aside to pay interest', authorizedBy: { kind: 'parent', person: parents[0] },
        lines: [{ account: houseId('reserve', 'gold'), delta: -40 }, { account: houseId('interest', 'gold'), delta: 40 }] }));
    }
    await at(480, 'morning', async (random) => {
      for (const person of earners) if (random() < HABITS[person].morning) await pay(person, 1, pick(random, MORNING_CHORES), approver(random));
    });
    if (which >= 1 && which <= 5) {
      await at(945, 'lessons', async (random) => {
        for (const person of earners) {
          for (const [lesson, amount] of HABITS[person].lessons) if (random() < 0.88) await pay(person, amount, lesson, house);
        }
      });
    }
    await at(1125, 'evening', async (random) => {
      for (const person of earners) {
        const little = person === littlest;
        if (random() < HABITS[person].evening) await pay(person, little ? 1 : 2, pick(random, little ? LITTLE_CHORES : EVENING_CHORES), approver(random));
      }
    });

    if (which === 5 && here(giver)) await at(1140, 'friday', (random) => buy(giver, random() < 0.3 ? 'pick-the-film' : 'game-time-20', 'silver'));
    if (which === 6) {
      if (here(littlest)) await at(1140, 'toast', () => buy(littlest, 'honey-toast', 'silver'));
      if (here(giver)) {
        await at(1145, 'gift', async (random) => {
          const others = earners.filter((id) => id !== giver);
          if (!others.length || !has(giver, 'silver', 6)) return;
          await money.transfer({ from: giver, to: pick(random, others), currency: 'silver', amount: 6, intentId: `demo:${day}`, authorizedBy: self(giver),
            note: pick(random, ['You looked like you needed it', 'From the rich, which is me this week', 'No reason']) });
        });
      }
      if (here(saver)) await at(1150, 'games', async (random) => { if (random() < 0.35) await buy(saver, 'game-time-20', 'silver'); });
    }

    if (which === 0) {
      await at(1200, 'interest', () => savings.accrueAndMature());
      await at(1201, 'pool', () => addToPool());
      if (here(saver) && config.market.deposit_offers?.['four-week-jar']) {
        await at(1202, 'jar', async () => {
          const jar = Math.floor(shop.spendable(saver, 'gold')) - 1;
          const open = savings.accountsFor(saver).filter((account) => account.state === 'open').length;
          if (jar < 3 || open >= 2) return;
          await savings.openDeposit({ person: saver, offerId: 'four-week-jar', amount: Math.min(jar, 50), intentId: `demo:${day}`, authorizedBy: self(saver) });
        });
      }
      await at(1380, 'week-close', () => closeWeek());
      await at(1381, 'expiry', () => shop.expireEntitlements());
    }
  }
  counts.entries = store.readJournal().filter((txn) => isSeeded(txn.id)).length;

  if (window.first) {
    const rules = new EarnRulesService({
      store: new YamlEarnRulesStore({ configService: { getHouseholdPath: householdPath }, logger: noLogger }),
      clock: () => new Date(localToIso(`${shiftDate(today, -HISTORY_DAYS)} 09:00:00`, timeZone)), logger: noLogger,
    });
    if ((await rules.get()).revision === 0) await rules.replace({ doc: { currency: 'silver', rules: RULES, users: {} }, actorId: parents[0] });
  }
  window.close();
  return counts;
}
