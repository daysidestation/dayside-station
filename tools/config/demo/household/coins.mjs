/**
 * The household coin economy: chores and lessons pay silver, silver becomes
 * gold on Sunday, and the store, gifts, savings and a shared pool take it from
 * there. Every entry goes through the market's own ledger and services.
 *
 * The journal only ever grows: each run adds the moments since the last one and
 * leaves everyone else's entries alone. A moment's choices and ids depend on
 * the seed, the day and the moment, so several runs through a day write what
 * one evening run would.
 *
 * The journal has one file per UTC day. While a server runs it writes today's,
 * so this then stops at the last UTC midnight and never touches that file.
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
import { readContent } from '../content.mjs';
import { makeRandom, pick, shiftDate } from '../random.mjs';
import { localStamp, localToIso } from '../localTime.mjs';
import { SEEDED, dayName, isSeeded, minutesOf, noLogger, readYaml, writeYaml } from './files.mjs';
import { HISTORY_DAYS } from '../script.mjs';
import { openWindow } from './progress.mjs';
import { PEOPLE, inGroup } from './people.mjs';

const STORE = readContent('household/store');
const COINS = readContent('household/coins');
const GOLD_PER_SILVER = STORE.settings.week_close.convert[0].rate;
const POOL_TARGET = STORE.market.offers[COINS.pool_offer].price.gold.amount;
const JAR = STORE.market.deposit_offers[COINS.jar_offer].amount;

const economyConfig = (parents) => ({ ...STORE.settings, market: { mode: 'live', parents, ...STORE.market } });

const lastUtcMidnight = (instant) => new Date(Math.floor(Number(instant) / 86_400_000) * 86_400_000 - 1);

export async function seedCoins({ dataDir, today, now: wanted, seed, timeZone, users, dryRun = false, serverRunning = false }) {
  const clock = serverRunning ? lastUtcMidnight(wanted ?? new Date()) : wanted;
  const householdPath = (relative) => path.join(dataDir, 'household', relative);
  const configFile = householdPath('economy/config.yml');
  const parents = inGroup('parents', users);
  const earners = inGroup('earners', users);
  const existing = readYaml(configFile, null);
  const config = existing ?? economyConfig(parents);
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
  const at = async (name, act) => {
    const minute = minutesOf(COINS.times[name]);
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
    if (savers.length < 2 || !config.market.offers?.[COINS.pool_offer]) return;
    const mine = Object.values(money.pools()).filter((entry) => isSeeded(entry.id));
    const start = async (count) => {
      const { name, goal } = COINS.pools[count % COINS.pools.length];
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
    const quote = await shop.quote(savers[0], COINS.pool_offer, 'gold');
    await money.spendPool({ poolId: pool.id, offerId: COINS.pool_offer, quote, authorizedBy: self(savers[0]) });
    await start(mine.length + (open ? 0 : 1)); // the next thing to save for
  }

  const { giver, saver, littlest } = PEOPLE;
  const here = (person) => earners.includes(person);
  for (; day <= window.today; day = shiftDate(day, 1)) {
    const which = dayName(day);
    const approver = (random) => ({ kind: 'parent', person: pick(random, parents) });

    if (!ledger.findByRef('demo:reserve')) {
      await at('reserve', () => ledger.post({ type: 'reserve-fund', ref: 'demo:reserve', note: COINS.reserve.note, authorizedBy: { kind: 'parent', person: parents[0] },
        lines: [{ account: houseId('reserve', 'gold'), delta: -COINS.reserve.gold }, { account: houseId('interest', 'gold'), delta: COINS.reserve.gold }] }));
    }
    await at('morning', async (random) => {
      for (const person of earners) if (random() < COINS.people[person].morning_chance) await pay(person, COINS.chore_pay.morning, pick(random, COINS.chores.morning), approver(random));
    });
    if (which !== 'saturday' && which !== 'sunday') {
      await at('lessons', async (random) => {
        for (const person of earners) {
          for (const { note, silver } of COINS.people[person].lessons) if (random() < COINS.lesson_chance) await pay(person, silver, note, house);
        }
      });
    }
    await at('evening', async (random) => {
      for (const person of earners) {
        const kind = person === littlest ? 'little' : 'evening';
        if (random() < COINS.people[person].evening_chance) await pay(person, COINS.chore_pay[kind], pick(random, COINS.chores[kind]), approver(random));
      }
    });

    if (which === 'friday' && here(giver)) {
      const { usually, sometimes, chance_of_sometimes: chance } = COINS.friday_treat;
      await at('friday', (random) => buy(giver, random() < chance ? sometimes : usually, 'silver'));
    }
    if (which === 'saturday') {
      if (here(littlest)) await at('toast', () => buy(littlest, COINS.littlest_treat, 'silver'));
      if (here(giver)) {
        await at('gift', async (random) => {
          const others = earners.filter((id) => id !== giver);
          if (!others.length || !has(giver, 'silver', COINS.gift.silver)) return;
          await money.transfer({ from: giver, to: pick(random, others), currency: 'silver', amount: COINS.gift.silver, intentId: `demo:${day}`, authorizedBy: self(giver),
            note: pick(random, COINS.gift.notes) });
        });
      }
      if (here(saver)) await at('games', async (random) => { if (random() < COINS.saver_treat.chance) await buy(saver, COINS.saver_treat.offer, 'silver'); });
    }

    if (which === 'sunday') {
      await at('interest', () => savings.accrueAndMature());
      await at('pool', () => addToPool());
      if (here(saver) && config.market.deposit_offers?.[COINS.jar_offer]) {
        await at('jar', async () => {
          const jar = Math.floor(shop.spendable(saver, 'gold')) - 1;
          const open = savings.accountsFor(saver).filter((account) => account.state === 'open').length;
          if (jar < JAR.min || open >= 2) return;
          await savings.openDeposit({ person: saver, offerId: COINS.jar_offer, amount: Math.min(jar, JAR.max), intentId: `demo:${day}`, authorizedBy: self(saver) });
        });
      }
      await at('week-close', () => closeWeek());
      await at('expiry', () => shop.expireEntitlements());
    }
  }
  counts.entries = store.readJournal().filter((txn) => isSeeded(txn.id)).length;

  if (window.first) {
    const rules = new EarnRulesService({
      store: new YamlEarnRulesStore({ configService: { getHouseholdPath: householdPath }, logger: noLogger }),
      clock: () => new Date(localToIso(`${shiftDate(today, -HISTORY_DAYS)} 09:00:00`, timeZone)), logger: noLogger,
    });
    if ((await rules.get()).revision === 0) await rules.replace({ doc: { currency: 'silver', rules: STORE.earning_rules, users: {} }, actorId: parents[0] });
  }
  window.close();
  return counts;
}
