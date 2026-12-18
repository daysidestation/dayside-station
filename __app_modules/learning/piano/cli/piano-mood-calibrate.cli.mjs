#!/usr/bin/env node
/**
 * piano-mood-calibrate — measures the Learn coach's mood judge before it is switched on (`sheetmusic.moodJudge`).
 *
 * READ-ONLY over the data volume: every learner's practice records (`users/<id>/apps/piano/practice/*.yml`, the coach's
 * evidence) joined to their attempt records (`attempts/<day>/<id>.yml`). Evidence is cut into sittings the way the coach
 * cuts it (one household day, gaps under 15 minutes, a new sitting after an end-on-a-win), and a checkpoint is taken each
 * time the throttle (MOOD_DEFAULTS) would have asked. Each checkpoint gets the real summary (`moodSummary`) and a
 * heuristic label (`heuristicMood`, below: a proxy, not ground truth). No usage ledger is written.
 *
 * Usage: node __app_modules/learning/piano/cli/piano-mood-calibrate.cli.mjs --data <dataDir> [--limit N per label] [--concurrency N] [--dry]
 * Prints JSON.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { listSubdirectories, listYamlFiles, loadYamlSafe, dirExists } from '#system/utils/FileIO.mjs';
import { MOOD_DEFAULTS, MOOD_LABELS, moodDue, moodSummary } from '../../../../shared/music/learnMood.mjs';
import { moodQuestion, moodFromAnswer, moodState } from '../server/application/JudgeLearnMood.mjs';

const GAP_MS = 15 * 60 * 1000;

/**
 * The heuristic label of a summary (calibration only):
 * - disengaged: mashing (median gap < 60 ms and over 40 % simultaneous beyond the score's chords), or the last bin barely
 *   played (median cleanliness < 0.25), or three stalls;
 * - frustrated: 4+ takes since the last pass with the same red notes again (2+) or cleanliness falling by 0.15+, or 2 blow-ups;
 * - flowing: 2 of the last 3 takes passed and the sitting's latest half passes at 50 %+;
 * - trying: anything else.
 */
export function heuristicMood(summary) {
  const { sitting, now, steps } = summary;
  const last = steps.at(-1) ?? {};
  const touch = last.touch;
  if (touch && touch.medianGapMs < 60 && touch.simultaneousShare - (last.scoreChordShare ?? 0) > 0.4) return 'disengaged';
  if ((last.medianCleanliness ?? 1) < 0.25 || steps.reduce((n, s) => n + (s.stalls ?? 0), 0) >= 3) return 'disengaged';
  const recent = sitting.outcomes.slice(-3);
  if ((recent.match(/P/g) ?? []).length >= 2 && (sitting.passRate?.secondHalf ?? sitting.passRate?.firstHalf ?? 0) >= 0.5) return 'flowing';
  const falling = (sitting.cleanliness?.firstHalf ?? 0) - (sitting.cleanliness?.secondHalf ?? 1) >= 0.15;
  const sameRed = steps.reduce((n, s) => n + (s.sameRedNotesAgain ?? 0), 0);
  if ((sitting.takesSinceLastPass >= 4 && (sameRed >= 2 || falling)) || sitting.blowups >= 2) return 'frustrated';
  void now;
  return 'trying';
}

/** Sittings of one evidence list (oldest first). */
export function sittingsOf(evidence) {
  const list = [...evidence].filter((e) => e?.task && Number.isFinite(Date.parse(e.at))).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const out = [];
  let cur = [];
  for (const entry of list) {
    const prev = cur.at(-1);
    if (prev && (prev.dayKey !== entry.dayKey || Date.parse(entry.at) - Date.parse(prev.at) >= GAP_MS || prev.endedOnWin)) { out.push(cur); cur = []; }
    cur.push(entry);
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Checkpoints where the default throttle would have asked: `{ takes, mood }` replayed per sitting. */
export function checkpointsOf(sitting, config = MOOD_DEFAULTS) {
  const out = [];
  let mood = null;
  for (let i = 1; i <= sitting.length; i += 1) {
    const takes = sitting.slice(0, i);
    const now = takes.at(-1).at;
    if (!moodDue({ takes, mood, now, config: { ...config, enabled: true } })) continue;
    out.push({ takes, now });
    mood = { basis: takes.at(-1).id, at: now };
  }
  return out;
}

function readYaml(base) { try { return loadYamlSafe(base); } catch { return null; } }

/** Every checkpoint in the data dir, labelled. Read-only. */
export function loadCheckpoints(dataDir) {
  const users = path.join(dataDir, 'users');
  const items = [];
  for (const user of listSubdirectories(users)) {
    const dir = path.join(users, user, 'apps/piano/practice');
    if (!dirExists(dir)) continue;
    const attempts = path.join(users, user, 'apps/piano/attempts');
    const attemptOf = (entry) => readYaml(path.join(attempts, String(entry.at).slice(0, 10), entry.id));
    for (const file of listYamlFiles(dir)) {
      const evidence = readYaml(path.join(dir, file))?.learnCoach?.evidence;
      if (!Array.isArray(evidence)) continue;
      for (const sitting of sittingsOf(evidence)) {
        for (const cp of checkpointsOf(sitting)) {
          const summary = moodSummary({ takes: cp.takes.map((entry) => ({ entry, attempt: attemptOf(entry) })), now: cp.now });
          if (!summary) continue;
          items.push({ id: `${items.length}`, label: heuristicMood(summary), summary });
        }
      }
    }
  }
  return items;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, n) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } }));
  return out;
}

/** Ask the gateway about each item; agreement with the heuristic, confusion, cost. */
export async function runCalibration({ items, decisionGateway, concurrency = 4, costOf = () => 0 }) {
  let cost = 0;
  const rows = await pool(items, concurrency, async (it) => {
    try {
      const res = await decisionGateway.evaluate(moodState(it.summary).text, { mood: moodQuestion() }, { timeout: 20000 });
      cost += Number(costOf(res?.model, res?.usage)) || 0;
      const a = moodFromAnswer(res?.answers?.mood);
      return { label: it.label, judged: a?.label ?? null, confidence: a?.confidence ?? null, tokens: res?.usage?.inputTokens ?? null };
    } catch (err) { return { label: it.label, judged: null, error: err.message }; }
  });
  const ok = rows.filter((r) => r.judged);
  const confusion = Object.fromEntries(MOOD_LABELS.map((l) => [l, Object.fromEntries(MOOD_LABELS.map((m) => [m, ok.filter((r) => r.label === l && r.judged === m).length]))]));
  const acting = (l) => l === 'frustrated' || l === 'disengaged';
  return {
    n: rows.length, answered: ok.length, errors: rows.length - ok.length,
    agreement: ok.length ? Math.round((ok.filter((r) => r.judged === r.label).length / ok.length) * 1000) / 1000 : null,
    actAgreement: ok.length ? Math.round((ok.filter((r) => acting(r.judged) === acting(r.label)).length / ok.length) * 1000) / 1000 : null,
    falseActs: ok.filter((r) => acting(r.judged) && !acting(r.label)).length,
    confusion, meanInputTokens: ok.length ? Math.round(ok.reduce((s, r) => s + (r.tokens || 0), 0) / ok.length) : null,
    costUsd: Math.round(cost * 1e6) / 1e6,
  };
}

/** Up to `limit` per heuristic label, spread evenly over the set (deterministic). */
export function sample(items, limit) {
  return MOOD_LABELS.flatMap((label) => {
    const xs = items.filter((i) => i.label === label);
    if (xs.length <= limit) return xs;
    return Array.from({ length: limit }, (_, k) => xs[Math.floor((k * xs.length) / limit)]);
  });
}

async function loadRealRuntime() {
  const [{ getConfigService }, { JevAdapter }, { estimateCostUsd }, { default: axios }] = await Promise.all([
    import('../../../../tools/cli/_bootstrap.mjs'), import('#adapters/ai/JevAdapter.mjs'), import('#adapters/ai/aiPricing.mjs'), import('axios'),
  ]);
  const configService = await getConfigService();
  const apiKey = configService.getSystemAuth('jev', 'api_key');
  if (!apiKey) throw new Error('No Jev key: system auth jev.api_key is not set');
  const logger = { info() {}, debug() {}, warn() {}, error() {}, child() { return logger; } };
  // No usage ledger: the calibration never writes the data volume.
  return {
    decisionGateway: new JevAdapter({ apiKey }, { httpClient: axios, logger }).scoped({ app: 'piano', feature: 'learn-mood' }),
    costOf: (model, usage) => estimateCostUsd(model || 'jev', { promptTokens: usage?.inputTokens, completionTokens: usage?.outputTokens }),
  };
}

export async function main(argv, { loadRuntime = loadRealRuntime, stdout = process.stdout } = {}) {
  const opts = { limit: 10, concurrency: 4, data: null, dry: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--limit') opts.limit = Number(argv[++i]);
    else if (argv[i] === '--concurrency') opts.concurrency = Number(argv[++i]);
    else if (argv[i] === '--data') opts.data = argv[++i];
    else if (argv[i] === '--dry') opts.dry = true;
  }
  if (!opts.data) { stdout.write('--data <dataDir> is required\n'); return 2; }
  const all = loadCheckpoints(opts.data);
  const counts = Object.fromEntries(MOOD_LABELS.map((l) => [l, all.filter((i) => i.label === l).length]));
  const items = sample(all, opts.limit);
  if (opts.dry) { stdout.write(`${JSON.stringify({ checkpoints: all.length, counts, sampled: items.length, example: items[0]?.summary }, null, 2)}\n`); return 0; }
  const { runWithOrigin } = await import('#system/runtime/aiContext.mjs');
  const { decisionGateway, costOf } = await loadRuntime();
  const report = await runWithOrigin('cli:piano-mood-calibrate', () => runCalibration({ items, decisionGateway, concurrency: opts.concurrency, costOf }));
  stdout.write(`${JSON.stringify({ checkpoints: all.length, counts, sampled: items.length, ...report }, null, 2)}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
