// Composition for the household market (ops:docs/superpowers/specs/2026-11-28-household-economy-market-design.md).
// Builds the journal store, ledger, services, jobs and router. Ports that live
// in other modules (state gates, printers, users, the identity relay, the
// school calendar) are bound late with `bind()`, because those modules are
// composed after the economy.
import { weeklyPreview } from '../application/admin/WeeklyPreview.mjs';
import { weekWindowFor } from '../../../../learning/school/server/study-calendar.mjs';
import path from 'node:path';
import { YamlMarketStore } from '../adapters/persistence/YamlMarketStore.mjs';
import { resolveMarketConfig } from '../domain/market/config.mjs';
import { resultReviews } from '../application/ResultReviews.mjs';
import { MarketLedger } from '../application/market/MarketLedger.mjs';
import { MarketService } from '../application/market/MarketService.mjs';
import { ChoreService } from '../application/market/ChoreService.mjs';
import { MoneyService } from '../application/market/MoneyService.mjs';
import { SavingsService } from '../application/market/SavingsService.mjs';
import { IntentService } from '../application/market/IntentService.mjs';
import { BankReadModel } from '../application/market/BankReadModel.mjs';
import { MarketJobs } from '../application/market/MarketJobs.mjs';
import { LegacyLedgerMigration } from '../application/market/LegacyLedgerMigration.mjs';
import { MarketCalendar } from '../adapters/market/MarketCalendar.mjs';
import { MarketFacts } from '../adapters/market/MarketFacts.mjs';
import { MarketQuoteFeed } from '../adapters/market/MarketQuoteFeed.mjs';
import { MarketPrinter } from '../adapters/market/MarketPrinter.mjs';
import { MarketPeople } from '../adapters/market/MarketPeople.mjs';
import { createMarketRouter } from '../api/market.mjs';
import { NodeApplicationScheduler } from '#adapters/scheduling/NodeApplicationScheduler.mjs';
import { MarketArcadeGrants } from '../adapters/market/MarketArcadeGrants.mjs';
import { localParts } from '../adapters/market/MarketCalendar.mjs';
import { YamlEconomyConfigWriter } from '../adapters/config/YamlEconomyConfigWriter.mjs';
import { YamlSettingsDraftStore } from '../adapters/persistence/YamlSettingsDraftStore.mjs';
import { EconomySettingsService } from '../application/admin/EconomySettingsService.mjs';
import { CorrectionsService } from '../application/admin/CorrectionsService.mjs';
import { EconomyAdminReadModel } from '../application/admin/EconomyAdminReadModel.mjs';
import { journalWeekPaid } from '../application/admin/weekPaid.mjs';
import { payoutSettleWeek } from '../application/admin/settleWeek.mjs';
import { earningsWeekOwed } from '../application/admin/weekOwed.mjs';
import { previewDraft } from '../domain/market/settingsDraft.mjs';
import { evaluateSource } from '../domain/market/prices.mjs';
import { createEconomyAdminRouter, createUnavailableAdminRouter } from '../api/economyAdmin.mjs';
import { studyDayForInstant } from '../../../../learning/school/server/domain-study-day.mjs';

/** Market config lives under `market:` in the household economy config. */
export function marketConfigReader({ configService, logger }) {
  let lastRaw; let lastResolved; let reported = new Set();
  return () => {
    const raw = configService.getHouseholdAppConfig?.(null, 'economy')?.market ?? {};
    if (raw === lastRaw && lastResolved) return lastResolved;
    lastRaw = raw;
    lastResolved = resolveMarketConfig(raw);
    if (!lastResolved.valid) logger.error?.('economy.config.invalid', { errors: lastResolved.errors });
    const fresh = lastResolved.defaultsUsed.filter((k) => !reported.has(k));
    if (fresh.length) { logger.info?.('economy.config.default-used', { keys: fresh }); reported = new Set([...reported, ...fresh]); }
    return lastResolved;
  };
}

export function createMarketRuntime({ configService, logger = console, eventBus = null, economyEvents = null, timezone = null, boundaryHour = 4, clock = () => Date.now() }) {
  const log = logger.child ? logger.child({ module: 'economy-market' }) : logger;
  const getConfig = marketConfigReader({ configService, logger: log });
  const baseDir = configService.getHouseholdPath('apps/economy/market');
  const store = new YamlMarketStore({ baseDir });
  const events = {
    publish: (topic, payload) => { try { eventBus?.publish?.(topic, payload); eventBus?.broadcast?.('economy-market', { topic, ...payload }); } catch (e) { log.warn?.('economy.market.publish-failed', { topic, error: e.message }); } },
    coinsChanged: (p) => economyEvents?.coinsChanged?.(p),
  };
  const ledger = new MarketLedger({ store, getConfig, clock, events, logger: log });

  // Late-bound ports.
  const ports = { stateGates: null, householdId: null, printerRegistry: null, userService: null, parents: () => [], arcadeParent: () => false, listUsers: () => [], dayTypeFor: null, earnings: null };
  const calendar = new MarketCalendar({ timezone, boundaryHour, getConfig, dayTypeFor: (d) => ports.dayTypeFor?.(d) ?? null });
  const people = new MarketPeople({ userService: { getProfile: (id) => ports.userService?.getProfile?.(id) }, parents: () => getConfig().config.parents || ports.parents(), listUsers: () => ports.listUsers() });
  const gates = {
    isGranted: async ({ capabilityId, subjectId }) => {
      if (!ports.stateGates) throw new Error('state gates are not bound');
      const now = clock();
      const r = await ports.stateGates.getCurrentEntitlements(ports.householdId, { capabilityId, subjectKind: 'learner', subjectId });
      return r.items?.some((i) => i.decision === 'granted' && i.period.startsAt <= now && (i.period.endsAt == null || i.period.endsAt > now) && (i.validUntil == null || i.validUntil > now)) === true;
    },
  };
  const facts = new MarketFacts({ ledger, calendar, gates, people, logger: log, switches: () => store.readState('switches') });
  const quotes = new MarketQuoteFeed({ getConfig, logger: log, clock });
  const market = new MarketService({ ledger, facts, calendar, quotes, events, logger: log, people });
  facts.bindMarket(market);
  const printer = { print: (lines, opts) => (ports.printerRegistry ? new MarketPrinter({ timezone, printerRegistry: ports.printerRegistry, logger: log }).print(lines, opts) : Promise.resolve({ ok: false, error: 'no printer registry' })) };
  // Chores pay on the earning side, which is built after the market: until it is bound they are off.
  const chores = new ChoreService({
    ledger, calendar, people, events, logger: log,
    earnings: {
      mode: () => ports.earnings?.mode() ?? 'off',
      mint: (person, args) => ports.earnings.mint(person, args),
      payment: (person, ref) => ports.earnings?.payment(person, ref) ?? null,
    },
  });
  const money = new MoneyService({ ledger, market, facts, printer, people, events, logger: log, chores });
  const savings = new SavingsService({ ledger, market, facts, events, logger: log });
  // Review services are composed with the admin router after the bank.
  let admin;
  const reviewMember = (household, owner) => household === ports.householdId
    && (configService.getHouseholdUsers(household) ?? []).some(user =>
      (typeof user === 'string' ? user : user.username ?? user.userId ?? user.id) === owner);
  const reviewsFor = reviewer => {
    if (!reviewMember(ports.householdId, reviewer.person)) throw new Error('Reviewer is no longer a household member.');
    return admin.reviews;
  };
  const reviews = {
    forPeer: reviewer => reviewsFor(reviewer).forPeer(reviewer),
    peer: (id, reviewer) => reviewsFor(reviewer).peer(id, reviewer),
  };
  const intents = new IntentService({ ledger, market, money, savings, people, events, logger: log, reviews });
  // History names a payout by its earn rule's label. The rules arrive late
  // (`bindAdmin({ earnRules })`), so this reads them per call and is empty until then.
  // Its own slot: the admin's `late` is local to createAdmin.
  let earnRulesPort = null;
  const ruleLabels = async () => {
    const d = earnRulesPort ? await earnRulesPort.describe() : null;
    return Object.fromEntries((d?.ruleset?.rules ?? []).filter((r) => r?.id && r.label).map((r) => [r.id, r.label]));
  };
  const bank = new BankReadModel({ ledger, market, money, savings, intents, people, calendar, ruleLabels, chores,
    weekTerms: week => ports.weekTerms?.forWeek(week), closeMs: week => ports.weekTerms?.closeMs?.(week) });
  const jobs = new MarketJobs({ ledger, market, money, savings, intents,
    weekTerms: { forWeek: week => ports.weekTerms?.forWeek(week), closeMs: week => ports.weekTerms?.closeMs(week) },
    scheduler: new NodeApplicationScheduler(), calendar, bank, isParent: (p) => people.isParent(p), logger: log, events });
  let migration = null;
  let unsubscribeIdentity = null;
  let relay = null;

  /**
   * An admin is proven by a confirmed identify intent opened for that parent
   * by name (never an identify-anyone one), within 10 minutes. There is no
   * device-less fallback: an admin scan elsewhere proves nothing here.
   */
  const approverCheck = async (parentIntentId) => {
    if (!parentIntentId) return null;
    const i = intents.get(parentIntentId);
    const by = i?.confirmations?.at(-1)?.by;
    if (i && i.state === 'done' && i.action === 'identify' && !i.anyone && i.owner === by && people.isParent(by) && clock() - Date.parse(i.createdAt) < 10 * 60000) return by;
    return null;
  };

  const arcadeGrants = new MarketArcadeGrants({ market, intents, getConfig, isAdmin: async (u) => ports.arcadeParent(u) === true, logger: log });

  /* ---- the economy Admin (/api/v1/admin/economy) ---- */
  // A broken Admin must not take the market (or boot) down with it: log it,
  // and the Admin's routes answer 503 ADMIN_UNAVAILABLE.
  try {
    admin = createAdmin({ configService, store, baseDir, ledger, market, money, intents, bank, jobs, facts, calendar, people, getConfig, terms: () => ports.weekTerms, getMigration: () => migration, timezone, boundaryHour, clock, log });
  } catch (error) {
    log.error?.('economy.admin.unavailable', { error: error.message, stage: 'create' });
    admin = { router: createUnavailableAdminRouter(error.message), read: null, settings: null, corrections: null, bind() {} };
  }

  const router = createMarketRouter({ ledgerStore: () => admin.read?.ledgerStore(), reviewMember, market, money, savings, intents, bank, ledger, jobs, getMigration: () => migration, approverCheck, chores, logger: log });

  return {
    store, ledger, market, money, chores, savings, intents, bank, jobs, quotes, getConfig, router, arcadeGrants,
    facts, calendar, people,
    reviews: admin.reviews, adminRouter: admin.router, adminRead: admin.read, settings: admin.settings, corrections: admin.corrections,
    /**
     * Late ports for the Admin: earn rules (economy API), what a learner is
     * owed for a week and the payout (the earnings runtime), and readers of other modules'
     * config for the rollout checklist.
     */
    bindAdmin(ports = {}) {
      if (ports.earnRules?.describe) earnRulesPort = ports.earnRules;
      try { admin.bind(ports); } catch (error) {
        log.error?.('economy.admin.bind-failed', { error: error.message, ports: Object.keys(ports) });
      }
    },
    /** A grown-up's barcode scan of a printed certificate or voucher (only from listed scanners). */
    async redeemScan({ token, device }) {
      const scanners = getConfig().config.redemption?.scanners || [];
      if (!scanners.includes(device)) {
        const e = new Error('This scanner cannot pay out certificates.'); e.code = 'NOT_PARENT'; throw e;
      }
      return money.redeem({ token, parent: `scanner:${device}` });
    },
    bind({ stateGates, householdId, printerRegistry, userService, parents, arcadeParent, listUsers, dayTypeFor, identityRelay, legacyDatastore, earnings, weekTerms } = {}) {
      if (weekTerms) ports.weekTerms = weekTerms;
      if (stateGates) ports.stateGates = stateGates;
      if (householdId) ports.householdId = householdId;
      if (printerRegistry) ports.printerRegistry = printerRegistry;
      if (userService) ports.userService = userService;
      if (parents) ports.parents = parents;
      // Whose arcade play has no limit: the household's answer, as for the play hours. `parents` keeps the bank.
      if (arcadeParent) ports.arcadeParent = arcadeParent;
      if (listUsers) ports.listUsers = listUsers;
      if (dayTypeFor) ports.dayTypeFor = dayTypeFor;
      if (earnings) ports.earnings = earnings;
      if (legacyDatastore && !migration) migration = new LegacyLedgerMigration({ legacyDatastore, ledger, listUsers: () => ports.listUsers(), logger: log });
      if (identityRelay?.onMatched && !unsubscribeIdentity) {
        relay = identityRelay;
        unsubscribeIdentity = identityRelay.onMatched((m) => intents.onMatched(m));
        log.info?.('economy.market.identity-bound', {});
      }
    },
    start() {
      jobs.start();
      chores.recover().catch((error) => log.error?.('economy.chore.recover-failed', { error: error.message, code: error.code ?? null }));
      quotes.start(getConfig().config.jobs?.feed_poll_every_ms ?? 300000);
      log.info?.('economy.market.started', { mode: getConfig().config.mode, valid: getConfig().valid, baseDir: path.basename(baseDir) });
    },
    stop() { jobs.stop(); quotes.stop(); unsubscribeIdentity?.(); },
  };
}

/** The next Saturday 12:00 household time strictly after nowMs (the ring contest close). */
export function nextSaturdayNoonMs(nowMs, timezone) {
  const p = localParts(nowMs, timezone);
  const midnight = nowMs - ((p.hour * 60 + p.minute) * 60 + p.second) * 1000 - (nowMs % 1000);
  let at = midnight + ((6 - p.weekday + 7) % 7) * 86400000 + 12 * 3600000;
  if (at <= nowMs) at += 7 * 86400000;
  return at;
}

/** The gold a silver turns into at the week close: the market's source, else the economy week close, else 0.1. */
export function closeRateReader({ configService, getConfig, market, logger }) {
  return () => {
    const cfg = getConfig().config;
    if (cfg.price_sources?.['silver-to-gold']) {
      try { return evaluateSource('silver-to-gold', market.priceContext()).value; } catch (e) {
        logger.warn?.('economy.admin.close-rate.failed', { error: e.message });
      }
    }
    const rate = configService.getHouseholdAppConfig?.(null, 'economy')?.week_close?.convert?.[0]?.rate;
    return Number.isFinite(rate) ? rate : 0.1;
  };
}

function createAdmin({ configService, terms, store, baseDir, ledger, market, money, intents, bank, jobs, facts, calendar, people, getConfig, getMigration, timezone, boundaryHour, clock, log }) {
  const adminLog = log.child ? log.child({ submodule: 'admin' }) : log;
  const late = { earnRules: null, weekOwed: null, settleWeek: null, ledgerStore: () => 'per-user' };
  const filePath = configService.getHouseholdAppConfigPath?.(null, 'economy');
  const historyDir = filePath ? path.join(path.dirname(filePath), 'config.history') : null;
  const nextMonday = () => {
    const day = studyDayForInstant(clock(), { timezone, boundaryHour });
    return new Date(Date.parse(weekWindowFor(day).from) + 7 * 86400000).toISOString().slice(0, 10);
  };
  const settings = filePath ? new EconomySettingsService({
    nextMonday,
    writer: new YamlEconomyConfigWriter({ filePath, historyDir, clock }),
    reload: () => { configService.reloadHouseholdAppConfig(null, 'economy'); },
    draftStore: new YamlSettingsDraftStore({ baseDir }),
    resolve: resolveMarketConfig,
    preview: (cfg) => {
      const nowMs = clock();
      return previewDraft(cfg, { ctxAt: (ms) => ({ ...market.priceContext(ms), sources: cfg.price_sources }), nowMs, saturdayMs: nextSaturdayNoonMs(nowMs, timezone) });
    },
    logger: adminLog,
    clock,
  }) : null;
  if (!settings) adminLog.info?.('economy.admin.settings.unavailable', { reason: 'no economy config path' });
  const studyDayFor = (ms) => studyDayForInstant(ms, { timezone, boundaryHour });
  const legacyRate = closeRateReader({ configService, getConfig, market, logger: adminLog });
  const corrections = new CorrectionsService({
    ledger,
    earnings: {
      weekPaid: journalWeekPaid({ ledger, studyDayFor }),
      weekOwed: async (person, week) => {
        if (!late.weekOwed) throw Object.assign(new Error('the earnings preview is not bound yet'), { code: 'NO_EARNINGS' });
        return late.weekOwed(person, week);
      },
      settleWeek: async (args) => {
        if (!late.settleWeek) throw Object.assign(new Error('the payout is not bound yet'), { code: 'NO_EARNINGS' });
        return late.settleWeek(args);
      },
    },
    people: { list: () => (people.list() || []).filter((p) => !people.isParent(p)) },
    closeRate: async week => (await terms()?.forWeek(week))?.silverToGold ?? legacyRate(),
    ledgerStore: () => late.ledgerStore(),
    logger: adminLog,
  });
  const read = new EconomyAdminReadModel({ ledger, market, bank, jobs, facts, calendar, studyDayFor, getMigration, ledgerStore: () => late.ledgerStore() });
  const unbound = (what) => Object.assign(new Error(`${what} is not available yet`), { code: 'NO_EARN_RULES' });
  const need = (port, what) => {
    if (!port) throw unbound(what);
    return port;
  };
  const rulesPort = () => need(late.earnRules, 'earn rules');
  const learners = async () => late.preview?.displayLearners
    ? late.preview.displayLearners() : (people.list() || []).filter(id => !people.isParent(id));
  const earnRules = {
    describe: async () => ({ ...await rulesPort().describe({ scheduled: true }), nextMonday: nextMonday(), learners: await learners() }),
    replace: args => rulesPort().replace({ ...args, nextMonday }),
    history: () => rulesPort().history(),
  };
  const weekly = weeklyPreview({
    terms: () => need(terms(), 'weekly terms'), earnings: () => need(late.preview, 'earnings'),
    listUsers: () => need(late.listUsers, 'household users')(),
    economy: () => need(late.economy, 'wallet'), learners, earnRules: rulesPort, nextMonday,
    legacyRate: () => {
      const rules = configService.getHouseholdAppConfig?.(null, 'economy')?.week_close?.convert;
      return Array.isArray(rules) ? rules.find(row => row?.from === 'silver' && row.to === 'gold')?.rate : null;
    },
  });
  const earningsWhatIf = ({ week }) => corrections.weekRows({ weeks: [week || studyDayFor(clock())] });
  const noSettings = new Proxy({}, { get: () => () => { throw Object.assign(new Error('economy settings are unavailable'), { code: 'CONFIG_UNREADABLE' }); } });
  const reviews = resultReviews({ store, terms, preview: () => late.preview, clock,
    isParent: id => people.isParent(id), changed: source => late.onReview?.(source) });
  const router = createEconomyAdminRouter({
    reviews,
    settings: settings || noSettings, weekly, corrections, read, earnRules, earningsWhatIf, money, market, intents, ledger, getMigration, logger: adminLog,
  });
  return {
    router, reviews, read, settings, corrections,
    /**
     * ledgerStore() is the store chosen at boot; configuredLedgerStore() what
     * the config says now (they differ until a restart).
     */
    bind({ economy, onReview, listUsers, earnRules: rules, weekOwed, earningsPreview, payout, gamesConfig, emulatorSettings, fitnessNav, ledgerStore, configuredLedgerStore } = {}) {
      if (onReview) late.onReview = onReview;
      if (listUsers) late.listUsers = listUsers;
      if (economy) late.economy = economy;
      if (earningsPreview) late.preview = earningsPreview;
      if (rules) late.earnRules = rules;
      if (typeof weekOwed === 'function') late.weekOwed = weekOwed;
      // The earnings preview gives what is owed: fresh, null off the roster.
      if (earningsPreview) late.weekOwed = earningsWeekOwed(earningsPreview);
      // Backfill and reprice pay through the payout itself (PayoutService).
      if (payout) late.settleWeek = payoutSettleWeek(payout);
      if (typeof ledgerStore === 'function') late.ledgerStore = ledgerStore;
      read.bind({ gamesConfig, emulatorSettings, fitnessNav, configuredLedgerStore });
    },
  };
}
