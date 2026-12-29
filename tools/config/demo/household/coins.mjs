/**
 * The household coin economy: chores, lessons and workouts pay silver, silver
 * becomes gold on Sunday, and the store, gifts, savings, made-up companies and a
 * shared pool take it from there. Every entry goes through the app's own ledger and services.
 *
 * The journal only ever grows: each run adds the moments since the last one and
 * leaves everyone else's entries alone. A moment's choices and ids depend on
 * the seed, the day and the moment, so several runs through a day write what
 * one evening run would.
 *
 * The journal has one file per UTC day. While a server runs it writes today's,
 * so this then stops at the last UTC midnight and never touches that file.
 * Chores and what the earning rules pay belong to the server then: this writes
 * them only before one starts.
 */
import path from 'node:path';
import { JournalEconomyDatastore } from '../../../../__app_modules/money/economy/server/adapters/persistence/JournalEconomyDatastore.mjs';
import { YamlEarnRulesStore } from '../../../../__app_modules/money/economy/server/adapters/persistence/YamlEarnRulesStore.mjs';
import { YamlMarketStore } from '../../../../__app_modules/money/economy/server/adapters/persistence/YamlMarketStore.mjs';
import { MarketCalendar } from '../../../../__app_modules/money/economy/server/adapters/market/MarketCalendar.mjs';
import { MarketFacts } from '../../../../__app_modules/money/economy/server/adapters/market/MarketFacts.mjs';
import { CorrectionsService } from '../../../../__app_modules/money/economy/server/application/admin/CorrectionsService.mjs';
import { EarnRulesService } from '../../../../__app_modules/money/economy/server/application/EarnRulesService.mjs';
import { EconomyService } from '../../../../__app_modules/money/economy/server/application/EconomyService.mjs';
import { ChoreService } from '../../../../__app_modules/money/economy/server/application/market/ChoreService.mjs';
import { MarketLedger } from '../../../../__app_modules/money/economy/server/application/market/MarketLedger.mjs';
import { MarketService } from '../../../../__app_modules/money/economy/server/application/market/MarketService.mjs';
import { MoneyService } from '../../../../__app_modules/money/economy/server/application/market/MoneyService.mjs';
import { SavingsService } from '../../../../__app_modules/money/economy/server/application/market/SavingsService.mjs';
import { choreIsOn, choreRef } from '../../../../__app_modules/money/economy/server/domain/market/chores.mjs';
import { resolveMarketConfig } from '../../../../__app_modules/money/economy/server/domain/market/config.mjs';
import { instrumentToken } from '../../../../__app_modules/money/economy/server/domain/market/instruments.mjs';
import { houseId, movementLines, walletId } from '../../../../__app_modules/money/economy/server/domain/market/journal.mjs';
import { readContent } from '../content.mjs';
import { makeRandom, pick, shiftDate } from '../random.mjs';
import { localStamp, localToIso } from '../localTime.mjs';
import { SEEDED, dayName, isSeeded, minutesOf, noLogger, readYaml, scriptWeek, writeYaml } from './files.mjs';
import { earnedSoFar } from './earned.mjs';
import { HISTORY_DAYS } from '../script.mjs';
import { openWindow, wallClock } from './progress.mjs';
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
  const mode = config.mode ?? 'off';
  const window = openWindow('coins', { dataDir, today, now: clock, timeZone });
  const counts = { people: earners.length, days: 0, entries: 0, refused: 0 };
  for (let day = window.startDay; day <= window.today; day = shiftDate(day, 1)) counts.days += 1;
  if (dryRun) return counts;
  if (!existing) writeYaml(configFile, config);
  if (market.config.mode !== 'live') return counts; // a visitor switched the market off

  if (window.first) {
    const rules = new EarnRulesService({
      store: new YamlEarnRulesStore({ configService: { getHouseholdPath: householdPath }, logger: noLogger }),
      clock: () => new Date(localToIso(`${shiftDate(today, -HISTORY_DAYS)} 09:00:00`, timeZone)), logger: noLogger,
    });
    // Gems and pearls start on the Monday the demo's history starts in, not on the app's own first week.
    const weekday = new Date(`${window.startDay}T00:00:00Z`).getUTCDay();
    const awardsFrom = shiftDate(window.startDay, -((weekday + 6) % 7));
    const dated = STORE.earning_rules.map((rule) => (rule.award ? { ...rule, effective: { from: awardsFrom } } : rule));
    if ((await rules.get()).revision === 0) {
      await rules.replace({ doc: { currency: 'silver', awardsFrom, weeklyGoldFrom: null, gemLimits: [], rules: dated, users: {} }, actorId: parents[0] });
    }
  }
  const instant = clock ?? new Date(localToIso(window.until, timeZone));
  const since = window.first ? window.startDay : wallClock(new Date(store.readJournal()[0]?.at ?? instant), timeZone).slice(0, 10);
  const earned = mode === 'live' && !serverRunning
    ? await earnedSoFar({ dataDir, timeZone, since, now: instant, people: earners, lessonsAt: COINS.times.lessons }) : [];

  // One clock and one id counter, both set by the moment being written.
  let day = window.startDay;
  let now = 0;
  let moment = '';
  let serial = 0;
  const newId = (kind) => `${SEEDED}${kind}-${day}-${moment}-${serial += 1}`;
  const at = async (name, act, time = COINS.times[name]) => {
    const minute = minutesOf(time);
    if (!window.includes(day, minute)) return;
    const instantOf = Date.parse(localToIso(localStamp(day, minute), timeZone));
    await payEarned(instantOf);
    now = instantOf;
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
  const money = new MoneyService({ ledger, market: shop, facts, logger: noLogger, newId, printer: { print: async () => ({ ok: true }) } });
  const savings = new SavingsService({ ledger, market: shop, facts, logger: noLogger, newId });

  const corrections = new CorrectionsService({ ledger, ledgerStore: () => config.ledger, newId: () => newId('batch'), logger: noLogger });

  const economy = new EconomyService({
    datastore: new JournalEconomyDatastore({ legacy: { readWallet: () => null, writeWallet() {} }, ledger, hasUser: (id) => earners.includes(id) }),
    configProjection: { policy: () => null, hasUser: (id) => earners.includes(id) },
    clock: () => new Date(now), timezone: timeZone, newTransactionId: () => newId('txn'), logger: noLogger,
  });
  const chores = new ChoreService({
    ledger, calendar, logger: noLogger,
    earnings: { mode: () => mode, mint: (person, payment) => economy.mint(person, payment), payment: (person, ref) => economy.payment(person, ref) },
  });
  /** Pays what the rules owe up to a moment. */
  async function payEarned(until) {
    while (earned.length && earned[0].at <= until) {
      const { person, at: when, payment } = earned.shift();
      now = when;
      moment = `${payment.ref}-${payment.amount}`;
      serial = 0;
      await economy.mint(person, payment);
    }
  }

  const house = { kind: 'system', job: 'demo' };
  const self = (person) => ({ kind: 'self', person });
  const has = (person, currency, amount) => shop.spendable(person, currency) >= amount;
  const buy = async (person, offer, currency) => {
    if (!config.market.offers?.[offer]) return;
    const quote = await shop.quote(person, offer, currency);
    if (quote.outcome !== 'allow' || !has(person, currency, quote.amount)) return;
    const { entitlement } = await shop.purchase({ person, quote, intentId: `demo:${day}:${offer}`, authorizedBy: self(person) });
    if (quote.kind === 'voucher') await money.printVoucher({ entitlement });
  };
  /** A treat is had on the day it is bought: a parent takes the slip. Without this they would all be refunded unused. */
  const handOver = async () => {
    for (const slip of Object.values(money.instruments())) {
      if (slip.kind === 'voucher' && slip.state === 'issued' && isSeeded(slip.id)) await money.redeem({ token: instrumentToken(slip), parent: parents[0] });
    }
  };

  const give = (from, to, amount, note) => money.transfer({ from, to, currency: 'silver', amount, intentId: `demo:${day}`, authorizedBy: self(from), note });
  const openJars = (person) => savings.accountsFor(person).filter((account) => account.kind === 'deposit' && account.state === 'open').length;
  const fillJar = (person, amount) => savings.openDeposit({ person, offerId: COINS.jar_offer, amount, intentId: `demo:${day}`, authorizedBy: self(person) });
  const sellsJar = Boolean(config.market.deposit_offers?.[COINS.jar_offer]);

  /** One of the small things written in coins.yml, if there are coins for it. */
  async function errand({ who: person, buy: offer, coins, give: gift, to, note, save, invest, in: company, chance = 1 }, random) {
    if (random() >= chance) return;
    if (offer) await buy(person, offer, coins);
    if (gift && earners.includes(to) && has(person, 'silver', gift)) await give(person, to, gift, note);
    if (save && sellsJar && !openJars(person) && has(person, 'gold', save)) await fillJar(person, save);
    if (invest && config.market.investing?.enabled && config.market.assets?.[company] && has(person, 'gold', invest * 2)) {
      await savings.buy({ person, assetId: company, amount: invest, intentId: `demo:${day}`, authorizedBy: self(person) });
    }
  }

  /** Yesterday's jobs were done and are approved now. The one that waits is done now. */
  async function morningChores(random) {
    const morning = now;
    const yesterday = shiftDate(day, -1);
    const instantOf = (date, name) => Date.parse(localToIso(localStamp(date, minutesOf(COINS.times[name])), timeZone));
    const records = () => store.readState('approvals');
    const approve = (id) => chores.decide(id, { approve: true, parent: pick(random, parents) });
    // Only those marked here: a visitor's own waits for the visitor.
    for (const record of Object.values(records())) {
      if (record.kind === 'chore' && record.state === 'pending' && record.day < day && Date.parse(record.createdAt) === instantOf(record.day, 'morning')) await approve(record.id);
    }
    for (const chore of market.config.chores) {
      const waits = chore.id === COINS.chores.waiting;
      for (const person of chore.who.filter((id) => earners.includes(id))) {
        const done = waits || random() < COINS.people[person].chore_chance;
        const doneOn = waits ? day : yesterday;
        const id = choreRef(chore.id, person, doneOn);
        if (!done || doneOn < since || records()[id] || !choreIsOn(chore, new Date(`${doneOn}T00:00:00Z`).getUTCDay())) continue;
        now = instantOf(doneOn, waits ? 'morning' : 'chores');
        await chores.markDone({ person, chore: chore.id });
        now = morning;
        if (!waits && records()[id].state === 'pending') await approve(id);
      }
    }
  }

  /** A parent puts a mistake right, as on Admin's Corrections page. */
  async function correct({ person, currency, amount, reason, undone }) {
    const [actor] = parents;
    const batch = await corrections.plan({ kind: 'adjust', actor, person, currency, delta: amount, reason });
    await corrections.apply({ id: batch.id, actor });
    if (undone) await corrections.undo({ id: batch.id, actor });
  }

  async function closeWeek() {
    for (const person of earners) {
      const wallet = walletId(person, 'silver');
      // What came in after the close, while a server ran, is next week's.
      const then = ledger.transactions().filter((txn) => Date.parse(txn.at) <= now).flatMap((txn) => txn.lines).reduce((sum, line) => sum + (line.account === wallet ? line.delta : 0), 0);
      const silver = Math.min(then, shop.spendable(person, 'silver'));
      if (silver <= 0) continue;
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

    if (!ledger.findByRef('demo:reserve')) {
      await at('reserve', () => ledger.post({ type: 'reserve-fund', ref: 'demo:reserve', note: COINS.reserve.note, authorizedBy: { kind: 'parent', person: parents[0] },
        lines: [{ account: houseId('reserve', 'gold'), delta: -COINS.reserve.gold }, { account: houseId('interest', 'gold'), delta: COINS.reserve.gold }] }));
    }
    if (!serverRunning && mode !== 'off') await at('morning', (random) => morningChores(random));
    for (const [index, item] of COINS.errands.entries()) {
      if (item.on === which && here(item.who)) await at(`errand${index + 1}`, (random) => errand(item, random), item.at);
    }
    for (const correction of COINS.corrections) {
      if (correction.on === `${scriptWeek(day)} ${which}` && here(correction.person)) await at(correction.at, () => correct(correction));
    }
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
          await give(giver, pick(random, others), COINS.gift.silver, pick(random, COINS.gift.notes));
        });
      }
      if (here(saver)) await at('games', async (random) => { if (random() < COINS.saver_treat.chance) await buy(saver, COINS.saver_treat.offer, 'silver'); });
    }
    await at('treats', handOver);

    if (which === 'sunday') {
      await at('interest', () => savings.accrueAndMature());
      await at('pool', () => addToPool());
      if (here(saver) && sellsJar) {
        await at('jar', async () => {
          const jar = Math.floor(shop.spendable(saver, 'gold')) - 1;
          if (jar < JAR.min || openJars(saver) >= 2) return;
          await fillJar(saver, Math.min(jar, JAR.max));
        });
      }
      await at('week-close', () => closeWeek());
      await at('expiry', () => shop.expireEntitlements());
    }
  }
  await payEarned(Infinity);
  counts.entries = store.readJournal().filter((txn) => isSeeded(txn.id)).length;

  window.close();
  return counts;
}
