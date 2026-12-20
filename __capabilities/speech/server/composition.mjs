/**
 * Speech capability composition: reads the household `speech` config, picks
 * the provider adapter, and wires the use case and router.
 *
 * Config (`data/household/speech/config.yml`):
 *   enabled: true
 *   provider: openai | polly
 *   voice: <the provider's voice name>
 *   style: <how to speak; providers that cannot use it ignore it>
 *   profiles: { en: { voice, style }, ko: { provider, voice, style } }
 *     # a profile's own `provider` makes its lines on that provider (its own
 *     # account and budget); if it cannot be built, the profile falls back to
 *     # the primary provider's default for that language (`speech.profile.fallback`)
 *   openai: { model }            # optional
 *   polly:  { region, engine }   # optional; credentials come from secrets
 *   budgets:                     # USD; defaults 0.50/day, 5/month per account
 *     openai: { daily_usd, monthly_usd }
 *     polly:  { daily_usd, monthly_usd }
 *
 * Absent, disabled, or a provider that cannot be built: the module answers
 * `enabled: false` and the router 503s, so screens fall back to their own
 * voice. Never throws at boot.
 */
import { GetSpokenClip } from './application/usecases/GetSpokenClip.mjs';
import { VoiceProfile } from './domain/VoiceProfile.mjs';
import { createSpeechRouter } from './api/speechRouter.mjs';
import { OpenAISpeechGateway } from './adapters/openai/OpenAISpeechGateway.mjs';
import { PollySpeechGateway } from './adapters/polly/PollySpeechGateway.mjs';
import { FileSpokenClipRepository } from './adapters/FileSpokenClipRepository.mjs';
import { YamlSpeechSpendLedger } from './adapters/YamlSpeechSpendLedger.mjs';
import { SpeechBudget } from './domain/SpeechBudget.mjs';

/** Household day and month of an instant, in its time zone. */
export function periodInZone(timezone) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
  return (epochMs) => {
    const day = fmt.format(new Date(epochMs));
    return { day, month: day.slice(0, 7) };
  };
}

/** Default voice for a language on a provider, when the profile names none. */
function languageDefault(provider, lang, primaryVoice) {
  if (lang !== 'ko') return {};
  return provider === 'polly' ? { voice: 'Seoyeon' } : { voice: primaryVoice, style: 'Speak naturally in Korean.' };
}

/**
 * One provider's gateway, or why it cannot be built. Never throws.
 * @returns {{gateway: object}|{reason: string}}
 */
function buildGateway(provider, { config, openaiSpeechClient, httpClient, secret }, { defaultVoice } = {}) {
  try {
    const voice = defaultVoice ? { defaultVoice } : {};
    if (provider === 'openai') {
      if (!openaiSpeechClient?.isConfigured?.()) return { reason: 'openai-not-configured' };
      return { gateway: new OpenAISpeechGateway({ client: openaiSpeechClient, ...(config.openai?.model ? { model: config.openai.model } : {}), ...voice }) };
    }
    if (provider === 'polly') {
      const accessKeyId = secret('AWS_POLLY_ACCESS_KEY_ID');
      const secretAccessKey = secret('AWS_POLLY_SECRET_ACCESS_KEY');
      if (!accessKeyId || !secretAccessKey || !httpClient) return { reason: 'polly-not-configured' };
      return {
        gateway: new PollySpeechGateway({
          httpClient,
          credentials: { accessKeyId, secretAccessKey },
          ...(config.polly?.region ? { region: config.polly.region } : {}),
          ...(config.polly?.engine ? { engine: config.polly.engine } : {}),
          ...voice,
        }),
      };
    }
    return { reason: `unknown-provider:${provider}` };
  } catch (err) {
    return { reason: `provider-failed:${err?.message ?? err}` };
  }
}

const budgetFor = (config, account) => {
  const limits = config.budgets?.[account] ?? {};
  return new SpeechBudget({ dailyUsd: limits.daily_usd, monthlyUsd: limits.monthly_usd });
};

/**
 * @param {object} deps
 * @param {object|null} deps.config the household `speech` block
 * @param {object|null} [deps.openaiSpeechClient] `OpenAITTSAdapter` (or a scoped view of it)
 * @param {object|null} [deps.httpClient] `{downloadBuffer}` for providers called directly
 * @param {(name: string) => string|null} [deps.secret] reads a named secret
 * @param {string|null} deps.clipRoot absolute directory for kept clips
 * @param {string|null} deps.spendPath the spend ledger file (no extension); speech stays off without it
 * @param {string|null} [deps.timezone] household zone for budget days and months
 * @param {object} [deps.logger]
 * @returns {{enabled: boolean, provider: string|null, router: import('express').Router, getSpokenClip: GetSpokenClip|null}}
 */
export function createSpeechModule({
  config = null, openaiSpeechClient = null, httpClient = null, secret = () => null, clipRoot = null,
  spendPath = null, timezone = null, logger = console, now = () => Date.now(),
} = {}) {
  const log = logger.child?.({ module: 'speech' }) ?? logger;
  const off = (reason) => {
    if (reason) log.warn?.('speech.disabled', { reason });
    return { enabled: false, provider: null, router: createSpeechRouter({ getSpokenClip: null }), getSpokenClip: null };
  };

  if (!config || config.enabled === false) return off(null);
  if (!clipRoot) return off('no-clip-root');
  if (!spendPath) return off('no-spend-ledger');
  const provider = String(config.provider ?? 'openai');

  const built = buildGateway(provider, { config, openaiSpeechClient, httpClient, secret });
  if (!built.gateway) return off(built.reason);
  const { gateway } = built;

  const budget = budgetFor(config, gateway.account);
  const profile = new VoiceProfile(config);
  const profiles = {};
  const routes = {};
  const routeLog = {};
  for (const lang of ['en', 'ko']) {
    const own = config.profiles?.[lang];
    const fallback = lang === 'en' ? config : languageDefault(provider, lang, profile.voice);
    const wanted = own?.provider ? String(own.provider) : provider;
    if (wanted === provider) {
      profiles[lang] = new VoiceProfile(own ?? fallback);
      continue;
    }
    const voiceConfig = { ...languageDefault(wanted, lang, null), ...own };
    const extra = buildGateway(wanted, { config, openaiSpeechClient, httpClient, secret }, { defaultVoice: voiceConfig.voice });
    if (!extra.gateway) {
      log.warn?.('speech.profile.fallback', { lang, provider: wanted, reason: extra.reason });
      profiles[lang] = new VoiceProfile(fallback);
      continue;
    }
    profiles[lang] = new VoiceProfile(voiceConfig);
    routes[lang] = { gateway: extra.gateway, budget: budgetFor(config, extra.gateway.account) };
    routeLog[lang] = extra.gateway.sourceId;
  }
  const getSpokenClip = new GetSpokenClip({
    gateway,
    routes,
    repository: new FileSpokenClipRepository({ root: clipRoot }),
    profile, profiles,
    spendLedger: new YamlSpeechSpendLedger({ basePath: spendPath }),
    budget,
    periodOf: periodInZone(timezone),
    now,
    logger: log,
  });
  log.info?.('speech.enabled', { provider, source: gateway.sourceId, dailyUsd: budget.dailyUsd, monthlyUsd: budget.monthlyUsd, ...(Object.keys(routeLog).length ? { routes: routeLog } : {}) });
  return { enabled: true, provider, router: createSpeechRouter({ getSpokenClip }), getSpokenClip };
}

export default createSpeechModule;
