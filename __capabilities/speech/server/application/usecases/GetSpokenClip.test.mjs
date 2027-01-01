import { describe, it, expect, vi } from 'vitest';
import { GetSpokenClip } from './GetSpokenClip.mjs';
import { VoiceProfile } from '../../domain/VoiceProfile.mjs';
import { SpeechBudget } from '../../domain/SpeechBudget.mjs';
import { InvalidSpokenLineError, SpeechUnavailableError } from '../../domain/errors.mjs';

const AUDIO = new Uint8Array([9, 9, 9]);

function memoryLedger(start = { dayUsd: 0, monthUsd: 0 }) {
  const spent = { ...start };
  return {
    spent: vi.fn(async () => ({ ...spent })),
    record: vi.fn(async (_a, { usd }) => { spent.dayUsd += usd; spent.monthUsd += usd; }),
  };
}

function harness({ kept = null, synth, save, find, now, maxNewClipsPerHour, failureBackoffMs, profiles, ledger = memoryLedger(), budget, cost = 0.001, periodOf } = {}) {
  const store = new Map(kept ? [[kept.text, kept.clip]] : []);
  const gateway = {
    sourceId: 'src-a',
    account: 'acct-a',
    estimateCostUsd: () => cost,
    synthesize: vi.fn(synth ?? (async () => ({ audio: AUDIO, contentType: 'audio/mpeg' }))),
  };
  const repository = {
    find: vi.fn(find ?? (async (_s, line) => store.get(line.text) ?? null)),
    save: vi.fn(save ?? (async (_s, line, _p, clip) => { store.set(line.text, clip); })),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() };
  const uc = new GetSpokenClip({
    gateway, repository, profiles, profile: new VoiceProfile({ voice: 'v', style: 's' }), logger,
    ...(now ? { now } : {}), ...(maxNewClipsPerHour ? { maxNewClipsPerHour } : {}), ...(failureBackoffMs ? { failureBackoffMs } : {}),
    spendLedger: ledger, ...(budget ? { budget } : {}), periodOf: periodOf ?? (() => ({ day: '2026-12-09', month: '2026-12' })),
  });
  return { uc, gateway, repository, logger, ledger };
}
const events = (fn, name) => fn.mock.calls.filter(([e]) => e === name).map(([, d]) => d);

describe('concurrent speech spending', () => {
  it.each(['dailyUsd', 'monthlyUsd'])('holds %s for concurrent lines sharing an account', async limit => {
    const { uc, gateway, ledger } = harness({ budget: new SpeechBudget({ [limit]: 0.1 }), cost: 0.06 });
    const results = await Promise.allSettled(['One', 'Two'].map(text => uc.execute({ text })));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(r => r.status === 'rejected').reason).toBeInstanceOf(SpeechUnavailableError);
    expect(gateway.synthesize).toHaveBeenCalledTimes(1);
    expect(ledger.record).toHaveBeenCalledTimes(1);
  });

  it('keeps parallel synthesis within budget and reserves an identical line only once', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const { uc, gateway, ledger, logger } = harness({
      budget: new SpeechBudget({ dailyUsd: 0.1 }), cost: 0.05,
      synth: async () => { await gate; return { audio: AUDIO, contentType: 'audio/mpeg' }; },
    });
    const results = Promise.allSettled(['First', ' First ', 'Second', 'Third'].map(text => uc.execute({ text })));
    await new Promise(resolve => setImmediate(resolve));
    const pending = gateway.synthesize.mock.calls.length;
    release();
    const outcomes = await results;
    expect(pending).toBe(2);
    expect(outcomes.map(r => r.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled', 'rejected']);
    expect(outcomes[0].value).toBe(outcomes[1].value);
    expect(ledger.record).toHaveBeenCalledTimes(2);
    expect(events(logger.warn, 'speech.budget.nearly-spent')).toHaveLength(1);
  });

  it.each(['TimeoutError', 'ProviderError'])('releases the hold after %s and backoff', async name => {
    let t = 0;
    const { uc, gateway, ledger } = harness({
      budget: new SpeechBudget({ dailyUsd: 0.1 }), cost: 0.1, now: () => t,
    });
    gateway.synthesize.mockRejectedValueOnce(Object.assign(new Error('failure'), { name }));
    await expect(uc.execute({ text: 'Retry' })).rejects.toBeInstanceOf(SpeechUnavailableError);
    expect(ledger.record).not.toHaveBeenCalled();
    t += 30_001;
    await expect(uc.execute({ text: 'Retry' })).resolves.toMatchObject({ fromCache: false });
    expect(ledger.record).toHaveBeenCalledTimes(1);
  });

  it('applies the shared hourly guard before concurrent provider calls', async () => {
    const { uc, gateway } = harness({ maxNewClipsPerHour: 1 });
    const results = await Promise.allSettled(['One', 'Two'].map(text => uc.execute({ text })));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(gateway.synthesize).toHaveBeenCalledTimes(1);
  });

  it('avoids counting a settling line twice when a second request arrives during a ledger write', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const ledger = memoryLedger();
    const persist = ledger.record.getMockImplementation();
    ledger.record.mockImplementationOnce(async (...args) => { await persist(...args); await gate; });
    const { uc, gateway } = harness({ ledger, budget: new SpeechBudget({ dailyUsd: 0.1 }), cost: 0.05 });
    const first = uc.execute({ text: 'First' });
    await new Promise(resolve => setImmediate(resolve));
    const both = Promise.allSettled([first, uc.execute({ text: 'Second' })]);
    await new Promise(resolve => setImmediate(resolve));
    release();
    expect((await both).map(r => r.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(gateway.synthesize).toHaveBeenCalledTimes(2);
    expect(ledger.record).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])('accounts for a paid line once after a ledger failure (committed %s)', async committed => {
    const ledger = memoryLedger();
    const persist = ledger.record.getMockImplementation();
    ledger.record.mockImplementationOnce(async (...args) => {
      if (committed) await persist(...args);
      throw Error('record failed');
    });
    const { uc, gateway, logger } = harness({ ledger, budget: new SpeechBudget({ dailyUsd: 0.1 }), cost: 0.05 });
    await uc.execute({ text: 'First' });
    await uc.execute({ text: 'Second' });
    await expect(uc.execute({ text: 'Third' })).rejects.toBeInstanceOf(SpeechUnavailableError);
    expect(gateway.synthesize).toHaveBeenCalledTimes(2);
    expect(events(logger.error, 'speech.budget.record-failed')).toHaveLength(1);
  });

  it('independently resets daily and monthly holds at the household boundary', async () => {
    let day = '2026-12-30';
    const { uc, gateway } = harness({
      periodOf: () => ({ day, month: day.slice(0, 7) }),
      budget: new SpeechBudget({ dailyUsd: 0.1, monthlyUsd: 0.15 }), cost: 0.08,
    });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    gateway.synthesize.mockImplementationOnce(async () => { await gate; return { audio: AUDIO, contentType: 'audio/mpeg' }; });
    const first = uc.execute({ text: 'Late' });
    try {
      await new Promise(resolve => setImmediate(resolve));
      day = '2026-12-31';
      await expect(uc.execute({ text: 'Next day' })).rejects.toBeInstanceOf(SpeechUnavailableError);
      day = '2027-01-01';
      await expect(uc.execute({ text: 'New month' })).resolves.toMatchObject({ fromCache: false });
    } finally { release(); await first; }
  });
});

describe('GetSpokenClip', () => {
  it('a kept clip is answered without synthesis', async () => {
    const { uc, gateway, logger } = harness({ kept: { text: 'Hi there.', clip: { audio: AUDIO, contentType: 'audio/mpeg' } } });
    const clip = await uc.execute({ text: ' Hi   there. ' });
    expect(clip.fromCache).toBe(true);
    expect(gateway.synthesize).not.toHaveBeenCalled();
    expect(events(logger.info, 'speech.clip.served')[0]).toMatchObject({ fromCache: true, chars: 9 });
  });

  it('a new line is made, kept, and answered; the repeat comes from the store', async () => {
    const { uc, gateway, repository } = harness();
    const first = await uc.execute({ text: 'All done today!' });
    expect(first.fromCache).toBe(false);
    expect(repository.save).toHaveBeenCalledWith('src-a', expect.objectContaining({ text: 'All done today!' }), expect.anything(), { audio: AUDIO, contentType: 'audio/mpeg' });
    expect((await uc.execute({ text: 'All done today!' })).fromCache).toBe(true);
    expect(gateway.synthesize).toHaveBeenCalledTimes(1);
  });

  it('two requests at once share one synthesis', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const { uc, gateway } = harness({ synth: async () => { await gate; return { audio: AUDIO, contentType: 'audio/mpeg' }; } });
    const both = Promise.all([uc.execute({ text: 'Next: Story time' }), uc.execute({ text: 'Next:  Story time' })]);
    await new Promise((r) => setTimeout(r, 0));
    release();
    const [a, b] = await both;
    expect(gateway.synthesize).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
  });

  it('a store that cannot be written still answers the clip', async () => {
    const { uc, logger } = harness({ save: async () => { throw new Error('EACCES'); } });
    expect((await uc.execute({ text: 'Hello' })).byteLength).toBe(3);
    expect(events(logger.warn, 'speech.clip.save-failed')).toHaveLength(1);
  });

  it('an unreadable store is treated as a miss', async () => {
    const { uc, gateway, logger } = harness({ find: async () => { throw new Error('EIO'); } });
    await uc.execute({ text: 'Hello' });
    expect(gateway.synthesize).toHaveBeenCalledTimes(1);
    expect(events(logger.warn, 'speech.clip.store-unreadable')).toHaveLength(1);
  });

  it('a provider failure is SpeechUnavailableError, logged, and nothing is kept', async () => {
    const { uc, repository, logger } = harness({ synth: async () => { throw new Error('503'); } });
    await expect(uc.execute({ text: 'Hello' })).rejects.toBeInstanceOf(SpeechUnavailableError);
    expect(repository.save).not.toHaveBeenCalled();
    expect(events(logger.warn, 'speech.clip.failed')[0]).toMatchObject({ error: '503' });
  });

  it('a bad line is refused before any work', async () => {
    const { uc, repository } = harness();
    await expect(uc.execute({ text: '' })).rejects.toBeInstanceOf(InvalidSpokenLineError);
    expect(repository.find).not.toHaveBeenCalled();
  });

  it('makes at most N new lines an hour; kept lines are still served', async () => {
    let t = 0;
    const { uc, gateway, logger } = harness({ now: () => t, maxNewClipsPerHour: 2 });
    await uc.execute({ text: 'one' });
    await uc.execute({ text: 'two' });
    await expect(uc.execute({ text: 'three' })).rejects.toBeInstanceOf(SpeechUnavailableError);
    expect(events(logger.warn, 'speech.clip.over-budget')).toHaveLength(1);
    expect((await uc.execute({ text: 'one' })).fromCache).toBe(true);
    t = 3_600_001;
    await uc.execute({ text: 'three' });
    expect(gateway.synthesize).toHaveBeenCalledTimes(3);
  });

  it('after a provider failure, backs off before trying a new line again', async () => {
    let t = 0;
    let fail = true;
    const { uc, gateway } = harness({ now: () => t, failureBackoffMs: 30_000, synth: async () => { if (fail) throw new Error('down'); return { audio: AUDIO, contentType: 'audio/mpeg' }; } });
    await expect(uc.execute({ text: 'a' })).rejects.toBeInstanceOf(SpeechUnavailableError);
    fail = false;
    t = 10_000;
    await expect(uc.execute({ text: 'b' })).rejects.toBeInstanceOf(SpeechUnavailableError);
    expect(gateway.synthesize).toHaveBeenCalledTimes(1);
    t = 30_001;
    expect((await uc.execute({ text: 'b' })).fromCache).toBe(false);
  });

  it('records what each new line cost; kept lines cost nothing', async () => {
    const { uc, ledger } = harness({ cost: 0.002 });
    await uc.execute({ text: 'Hello' });
    await uc.execute({ text: 'Hello' });
    expect(ledger.record).toHaveBeenCalledTimes(1);
    expect(ledger.record).toHaveBeenCalledWith('acct-a', { day: '2026-12-09', month: '2026-12', usd: 0.002, chars: 5 });
  });

  it('refuses a new line that would cross the daily or monthly budget, before spending', async () => {
    const budget = new SpeechBudget({ dailyUsd: 0.01, monthlyUsd: 1 });
    const day = harness({ budget, ledger: memoryLedger({ dayUsd: 0.0095, monthUsd: 0.5 }), cost: 0.001 });
    await expect(day.uc.execute({ text: 'Hello' })).rejects.toBeInstanceOf(SpeechUnavailableError);
    expect(day.gateway.synthesize).not.toHaveBeenCalled();
    expect(events(day.logger.warn, 'speech.budget.exhausted')[0]).toMatchObject({ account: 'acct-a', period: 'day', dailyUsd: 0.01 });
    const month = harness({ budget, ledger: memoryLedger({ dayUsd: 0, monthUsd: 0.9995 }), cost: 0.001 });
    await expect(month.uc.execute({ text: 'Hello' })).rejects.toBeInstanceOf(SpeechUnavailableError);
    expect(events(month.logger.warn, 'speech.budget.exhausted')[0]).toMatchObject({ period: 'month' });
  });

  it('a zero budget makes nothing new; kept clips still play', async () => {
    const { uc, gateway } = harness({ budget: new SpeechBudget({ dailyUsd: 0, monthlyUsd: 0 }), kept: { text: 'Hi', clip: { audio: AUDIO, contentType: 'audio/mpeg' } } });
    expect((await uc.execute({ text: 'Hi' })).fromCache).toBe(true);
    await expect(uc.execute({ text: 'New' })).rejects.toBeInstanceOf(SpeechUnavailableError);
    expect(gateway.synthesize).not.toHaveBeenCalled();
  });

  it('warns once when spend crosses 80% of a limit', async () => {
    const { uc, logger } = harness({ budget: new SpeechBudget({ dailyUsd: 0.01, monthlyUsd: 100 }), ledger: memoryLedger({ dayUsd: 0.0075, monthUsd: 0 }), cost: 0.001 });
    await uc.execute({ text: 'one' });
    await uc.execute({ text: 'two' });
    expect(events(logger.warn, 'speech.budget.nearly-spent')).toEqual([expect.objectContaining({ account: 'acct-a', period: 'day', limitUsd: 0.01 })]);
  });

  it('an unreadable ledger refuses new lines (an unknown spend may already be over)', async () => {
    const ledger = { spent: async () => { throw new Error('corrupt'); }, record: vi.fn() };
    const { uc, gateway, logger } = harness({ ledger });
    await expect(uc.execute({ text: 'Hello' })).rejects.toBeInstanceOf(SpeechUnavailableError);
    expect(gateway.synthesize).not.toHaveBeenCalled();
    expect(events(logger.error, 'speech.budget.unreadable')).toHaveLength(1);
  });

  it('will not run without a spend ledger', () => {
    expect(() => new GetSpokenClip({ gateway: { synthesize() {} }, repository: { find() {}, save() {} }, profile: new VoiceProfile(), periodOf: () => ({}) }))
      .toThrow(/budget/);
  });
});

it('separates simultaneous language profiles for identical text', async () => {
  const profiles = { en: new VoiceProfile({ voice: 'a' }), ko: new VoiceProfile({ voice: 'b' }) };
  const { uc, gateway } = harness({ profiles });
  await Promise.all(['en','ko'].map(lang => uc.execute({ text: '123', lang })));
  expect(gateway.synthesize.mock.calls.map(([, profile]) => profile.voice)).toEqual(['a','b']);
  await expect(uc.execute({ text: '123', lang: 'constructor' })).rejects.toThrow();
});

describe('GetSpokenClip with a language on its own gateway', () => {
  function routed({ koSynth, ledger = memoryLedger(), koBudget, now } = {}) {
    const ko = {
      sourceId: 'src-ko',
      account: 'acct-ko',
      estimateCostUsd: () => 0.002,
      synthesize: vi.fn(koSynth ?? (async () => ({ audio: AUDIO, contentType: 'audio/mpeg' }))),
    };
    const profiles = { en: new VoiceProfile({ voice: 'a' }), ko: new VoiceProfile({ voice: 'Seoyeon' }) };
    const h = harness({ profiles, ledger, now });
    const uc = new GetSpokenClip({
      gateway: h.gateway, repository: h.repository, profile: new VoiceProfile({ voice: 'v' }), profiles,
      routes: { ko: { gateway: ko, ...(koBudget ? { budget: koBudget } : {}) } },
      logger: h.logger, spendLedger: ledger, periodOf: () => ({ day: '2026-12-09', month: '2026-12' }),
      ...(now ? { now } : {}),
    });
    return { ...h, uc, ko };
  }

  it('ko is made by its own gateway and kept under its source; en stays on the primary', async () => {
    const { uc, gateway, ko, repository } = routed();
    await uc.execute({ text: 'Hello', lang: 'en' });
    await uc.execute({ text: '안녕', lang: 'ko' });
    expect(gateway.synthesize).toHaveBeenCalledTimes(1);
    expect(ko.synthesize).toHaveBeenCalledTimes(1);
    expect(ko.synthesize.mock.calls[0][1].voice).toBe('Seoyeon');
    expect(repository.save.mock.calls.map(([s]) => s)).toEqual(['src-a', 'src-ko']);
    expect(repository.find.mock.calls.map(([s]) => s)).toEqual(['src-a', 'src-ko']);
  });

  it('charges each clip to the account of the gateway that made it, against that account budget', async () => {
    const ledger = memoryLedger();
    const { uc, ko } = routed({ ledger, koBudget: new SpeechBudget({ dailyUsd: 0, monthlyUsd: 0 }) });
    await uc.execute({ text: 'Hello', lang: 'en' });
    expect(ledger.record.mock.calls.map(([a]) => a)).toEqual(['acct-a']);
    await expect(uc.execute({ text: '안녕', lang: 'ko' })).rejects.toBeInstanceOf(SpeechUnavailableError);
    expect(ko.synthesize).not.toHaveBeenCalled();
    expect(ledger.spent.mock.calls.map(([a]) => a)).toEqual(['acct-a', 'acct-ko']);
  });

  it('records ko spend on the ko account', async () => {
    const ledger = memoryLedger();
    const { uc } = routed({ ledger });
    await uc.execute({ text: '안녕', lang: 'ko' });
    expect(ledger.record).toHaveBeenCalledWith('acct-ko', expect.objectContaining({ usd: 0.002 }));
  });

  it('does not hold another account’s budget while the primary gateway is busy', async () => {
    const { uc, gateway, ko } = routed({ koBudget: new SpeechBudget({ dailyUsd: 0.002 }) });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    gateway.synthesize.mockImplementationOnce(async () => { await gate; return { audio: AUDIO, contentType: 'audio/mpeg' }; });
    const first = uc.execute({ text: 'Hello', lang: 'en' });
    try {
      await new Promise(resolve => setImmediate(resolve));
      await expect(uc.execute({ text: '안녕', lang: 'ko' })).resolves.toMatchObject({ fromCache: false });
      expect(ko.synthesize).toHaveBeenCalledTimes(1);
    } finally { release(); await first; }
  });

  it('a ko gateway outage backs off ko only; English clips are still made', async () => {
    const { uc, gateway, ko } = routed({ koSynth: async () => { throw new Error('polly down'); } });
    await expect(uc.execute({ text: '안녕', lang: 'ko' })).rejects.toBeInstanceOf(SpeechUnavailableError);
    await expect(uc.execute({ text: '하나', lang: 'ko' })).rejects.toBeInstanceOf(SpeechUnavailableError);
    expect(ko.synthesize).toHaveBeenCalledTimes(1);
    expect((await uc.execute({ text: 'Hello', lang: 'en' })).fromCache).toBe(false);
    expect(gateway.synthesize).toHaveBeenCalledTimes(1);
  });
});
