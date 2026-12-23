/**
 * The test harness of a synthetic installation. serverMain imports this file only after
 * syntheticFence.mjs has let the installation through, so a real one never loads it.
 *
 * Reference: __docs/reference/iam/test-harness.md
 */
import { randomUUID } from 'node:crypto';
import { SyntheticData } from '#adapters/harness/SyntheticData.mjs';
import { createHarnessRouter } from '#api/v1/routers/harness.mjs';
import { JobState } from '#domains/scheduling/entities/JobState.mjs';
import { signToken, verifyToken } from '#system/auth/jwt.mjs';
import { ControlledClock } from '#system/clock/ControlledClock.mjs';
import { requestInProcess } from '#system/http/inProcessRequest.mjs';
import { listenOnLoopback } from '#system/http/loopbackListener.mjs';
import { HarnessControl, HarnessRuns, harnessActions } from '../../../../__capabilities/iam/server/public.mjs';

const ISSUER = 'dayside-harness';
const LOGS_KEPT = 5000;
const REVOCATIONS = 'auth/harness-revocations';

export function createHarness({ fence, dispatcher, realNow = Date.now }) {
  const clock = new ControlledClock();
  const logs = [];
  dispatcher.simulatedNow = () => clock.now();
  dispatcher.addTransport({ name: 'harness', send(event) {
    logs.push(event);
    if (logs.length > LOGS_KEPT) logs.shift();
  } });
  let control = null;

  return {
    clock,
    recordEffect: fence.effects.record,

    /** The application hands over what the harness drives, once it is assembled. */
    install({ scopedAuth, configService, dataService, notificationService, eventBus, schedulerOrchestrator, jobStateStore, approvals, features, app, telegramSecretFor }) {
      if (!scopedAuth) throw new Error('The test harness needs a household with scoped sessions');
      const householdId = configService.getDefaultHouseholdId();
      const { catalog, accessService, accountSessions, sessionStore, directory, accounts, policies } = scopedAuth;
      for (const action of harnessActions) catalog.registerAction(action);
      const runs = new HarnessRuns({
        installationId: fence.installationId, householdId, realNow, clock: () => clock.epoch(), createId: randomUUID,
        sign: claims => signToken(claims, fence.key, { issuer: ISSUER, algorithm: 'HS256' }),
        verify: token => (token ? verifyToken(token, fence.key, { issuer: ISSUER, algorithms: ['HS256'], clockTimestamp: Math.floor(realNow() / 1000) }) : null),
        revocations: createRevocations(dataService),
        sessions: sessionStore, memberships: directory,
        credentialRevision: id => accounts.credentialFor(id)?.revision ?? null,
      });
      accessService.harness = runs;
      accountSessions.harness = runs;

      const data = new SyntheticData({ root: fence.dataRoot });
      control = new HarnessControl({
        runs, accessService, clock, installationId: fence.installationId, householdId,
        // The same token a sign-in would give, so every surface treats the persona as that member.
        issueToken({ member, session }) {
          const { secret, issuer, algorithm } = scopedAuth.routes.signingConfig();
          return signToken({ sub: member.personId, hid: householdId, aid: member.accountId, sid: session.id,
            iat: Math.floor(clock.epoch() / 1000), exp: Math.floor(session.expiresAt / 1000) }, secret, { issuer, algorithm });
        },
        reader: {
          file: path => data.file(path),
          database: (path, table) => data.database(path, table),
          audit: runId => data.audit(runId),
          effects: ({ after = 0, kind } = {}) => fence.effects.list().filter(row => row.seq > Number(after) && (!kind || row.kind === kind)),
          logs: ({ event, limit = 200 } = {}) => logs.filter(row => !event || row.event === event || row.event.startsWith(event + '.')).slice(-Number(limit)),
          metrics: () => ({ logs: dispatcher.getMetrics(), effects: fence.effects.list().length, memory: process.memoryUsage(), elapsedMs: clock.elapsed() }),
        },
        states: createStates({ approvals, features, policies, householdId, data, schedulerOrchestrator, jobStateStore }),
        jobs: {
          list: async () => (await schedulerOrchestrator.loadJobsWithState()).map(({ job, state }) => ({ id: job.id, enabled: job.enabled, ...state })),
          run: async id => {
            const known = (await schedulerOrchestrator.loadJobsWithState()).some(({ job }) => job.id === id);
            if (!known) return null;
            const { execution } = await schedulerOrchestrator.triggerJob(id, clock.now());
            return { id, status: execution.status, error: execution.error ?? null };
          },
        },
        functions: {
          'approvals.tick': () => approvals.tick(),
          'scheduler.run-due': async () => (await schedulerOrchestrator.runDueJobs(clock.now())).map(({ jobId, status }) => ({ jobId, status })),
        },
        inject: {
          notification: intent => notificationService.send(intent),
          // `bot` signs it as that bot's own platform would. Without it the headers go as given.
          webhook: ({ bot, path = `/api/v1/${bot}/webhook`, headers, body }) => {
            if (typeof path !== 'string' || !path.startsWith('/api/')) throw Object.assign(new Error('a webhook goes to an API path'), { code: 'invalid_state' });
            return requestInProcess(app, { path, body, headers: { ...headers,
              ...(bot && { 'X-Telegram-Bot-Api-Secret-Token': telegramSecretFor(bot) }) } });
          },
          event: ({ topic, payload }) => { eventBus.broadcast(topic, payload); return { topic }; },
        },
      });
    },

    listen({ logger }) {
      if (!control) throw new Error('The test harness was not installed');
      return listenOnLoopback({ router: createHarnessRouter({ control }), host: fence.host, port: fence.port,
        onRequestError: error => logger.error('harness.request_failed', { error: error.message, code: error.accessDecision?.reason ?? error.code }),
        onListenerError: error => logger.error('harness.listener_failed', { error: error.message }) });
    },
  };
}

function createStates({ approvals, features, policies, householdId, data, schedulerOrchestrator, jobStateStore }) {
  const job = async id => (await schedulerOrchestrator.loadJobsWithState()).find(row => row.job.id === id) ?? null;
  return {
    approval: approvals.requestStates,
    job: {
      read: async id => (await job(id))?.state ?? null,
      async check(id, value) {
        if (!await job(id)) throw new Error('there is no such job');
        if (!Number.isFinite(Date.parse(value?.nextRun))) throw new Error('a job state needs a next run time');
        if (value.lastRun && !(Date.parse(value.lastRun) < Date.parse(value.nextRun))) throw new Error('the next run is after the last one');
      },
      write: (id, value) => jobStateStore.saveState(schedulerOrchestrator.stateKey(id), new JobState({ ...value, jobId: id })),
    },
    feature: {
      read: id => { const row = features.list().find(feature => feature.id === id); return row ? { on: row.on } : null; },
      check(id, value) { if (typeof value?.on !== 'boolean') throw new Error('a feature is on or off'); },
      write: (id, value) => { features.set(id, value.on, 'test-harness'); },
      raw: false,
    },
    policy: {
      read: () => policies.read(householdId),
      check() {},
      // Publishing checks the whole policy against the catalog and the household.
      write: (_id, value) => { policies.activate(householdId, policies.read(householdId).revision, value); },
      raw: false,
    },
    // Any file of the data folder, as text. There are no rules to check, so raw only.
    file: { read: path => data.file(path), write: (path, value) => data.plant(path, value) },
  };
}

/** Revoked runs, kept until their token would have ended anyway. They survive a restart. */
function createRevocations(dataService) {
  const read = () => dataService.system.readStrictEntry(REVOCATIONS).value?.runs ?? {};
  return {
    has: runId => Object.hasOwn(read(), runId),
    add(runId, expiresAt) {
      if (!dataService.system.writeAtomic(REVOCATIONS, { runs: { ...read(), [runId]: expiresAt } })) throw new Error('Cannot save the revocation');
    },
  };
}
