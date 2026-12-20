/**
 * The volume control of what is playing on a channel (spec: 2026-12-18
 * in-player volume controls content).
 *
 * While a bound source on the channel names a `trimSelector` (bindSource),
 * the control shows the EFFECTIVE level of that source (channel × asset trim
 * × its own trim × content trim, on the household curve) and moving it
 * writes the content trim first: a show that is too quiet is fixed from the
 * control in one move. Past the trim's range the channel moves too, so up is
 * always louder (contentLevel.mjs). Level 0 is the channel's mute; any other
 * level unmutes it.
 *
 * With no such source the control is the channel's, as before.
 *
 * `setTrim(db)` sets that content trim directly (a Boost button: 2x is +6 dB),
 * logged `audio-mix.content-level.changed` with `via: 'trim'`.
 *
 * Each move logs `audio-mix.content-level.changed` with the effective level
 * it lands on; the server logs `audio-mix.content-trim.changed`.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { resolveContentTrim } from '../../../../shared/contracts/audio-mix/assetMap.mjs';
import { DEFAULT_RANGE_DB, DEFAULT_STEP } from '../../../../shared/contracts/audio-mix/levels.mjs';
import { effectiveContentLevel, planContentLevel, contentTrimTarget } from '../../../../shared/contracts/audio-mix/contentLevel.mjs';
import { useMix } from './MixProvider.jsx';
import { controlledContent, resolveBoundAsset, subscribeSources } from './bindSource.js';
import { getMixLogger } from './mixLog.js';

const round1 = (v) => Math.round(v * 10) / 10;

export function useContentLevel(channel) {
  const { view, apply, setContentTrim } = useMix();
  const read = useCallback(() => controlledContent(channel), [channel]);
  const content = useSyncExternalStore(subscribeSources, read, read);

  const setting = view?.channels?.[channel] ?? null;
  const channelLevel = setting?.level ?? null;
  const muted = Boolean(setting?.muted);
  const rangeDb = Number(view?.curve?.rangeDb) > 0 ? Number(view.curve.rangeDb) : DEFAULT_RANGE_DB;
  const step = Number(view?.step) > 0 ? Number(view.step) : DEFAULT_STEP;
  const trims = view?.contentTrims ?? {};

  const state = useMemo(() => {
    if (!content) {
      return { content: null, fixedTrimDb: 0, contentTrimDb: 0, selector: null, ...effectiveContentLevel({ channelLevel, muted, rangeDb }) };
    }
    const asset = resolveBoundAsset(content.assetId);
    const fixedTrimDb = (asset.kind === 'channel' ? (asset.trimDb ?? 0) : 0) + (content.sourceTrimDb ?? 0);
    const contentTrimDb = resolveContentTrim(trims, content.contentSelectors);
    const selector = contentTrimTarget(trims, content.contentSelectors, content.trimSelector);
    return { content, fixedTrimDb, contentTrimDb, selector, ...effectiveContentLevel({ channelLevel, muted, fixedTrimDb, contentTrimDb, rangeDb }) };
  }, [content, channelLevel, muted, rangeDb, trims]);

  const set = useCallback(async (target, origin = 'local-touch') => {
    const log = getMixLogger();
    const t = Math.min(100, Math.max(0, Math.round(Number(target) || 0)));
    if (t === 0 || !state.content || !state.selector) {
      // The channel's own control: 0 mutes it, anything else sets it.
      const res = await apply(t === 0 ? { channel, muted: true } : { channel, level: t }, origin);
      log.info('audio-mix.content-level.changed', {
        channel, assetId: state.content?.assetId ?? null, selector: null, target: t,
        from: round1(state.level), effectiveLevel: t, muted: t === 0, channelLevel: t === 0 ? channelLevel : t, previousChannelLevel: channelLevel, origin,
      });
      return res;
    }
    const plan = planContentLevel({ target: t, channelLevel, fixedTrimDb: state.fixedTrimDb, rangeDb, step });
    const writes = [];
    const hasOwn = Object.prototype.hasOwnProperty.call(trims, state.selector);
    if (!hasOwn || Math.abs(Number(trims[state.selector]) - plan.contentTrimDb) > 1e-9) {
      writes.push(setContentTrim(state.selector, plan.contentTrimDb, origin));
    }
    if (plan.channelLevel !== channelLevel) writes.push(apply({ channel, level: plan.channelLevel }, origin));
    else if (muted) writes.push(apply({ channel, muted: false }, origin));
    const landed = effectiveContentLevel({ channelLevel: plan.channelLevel, fixedTrimDb: state.fixedTrimDb, contentTrimDb: plan.contentTrimDb, rangeDb });
    log.info('audio-mix.content-level.changed', {
      channel, assetId: state.content.assetId, selector: state.selector, target: t,
      from: round1(state.level), effectiveLevel: round1(landed.level), effectiveDb: round1(landed.db),
      trimDb: plan.contentTrimDb, previousTrimDb: hasOwn ? Number(trims[state.selector]) : null,
      channelLevel: plan.channelLevel, previousChannelLevel: channelLevel, origin,
    });
    const results = await Promise.all(writes);
    return results.find((r) => r && r.ok === false) ?? { ok: true, plan };
  }, [apply, setContentTrim, channel, channelLevel, muted, rangeDb, step, trims, state]);

  const setTrim = useCallback(async (db, origin = 'local-touch') => {
    if (!state.content || !state.selector) return { ok: false, code: 'UNSUPPORTED' };
    const value = Number(db);
    const hasOwn = Object.prototype.hasOwnProperty.call(trims, state.selector);
    const landed = effectiveContentLevel({ channelLevel, muted, fixedTrimDb: state.fixedTrimDb, contentTrimDb: value, rangeDb });
    getMixLogger().info('audio-mix.content-level.changed', {
      channel, assetId: state.content.assetId, selector: state.selector, via: 'trim',
      from: round1(state.level), effectiveLevel: round1(landed.level), effectiveDb: Number.isFinite(landed.db) ? round1(landed.db) : null,
      trimDb: value, previousTrimDb: hasOwn ? Number(trims[state.selector]) : null, channelLevel, origin,
    });
    return setContentTrim(state.selector, value, origin);
  }, [setContentTrim, channel, channelLevel, muted, rangeDb, trims, state]);

  return useMemo(() => ({
    level: state.level,
    audible: state.audible,
    muted,
    channelLevel,
    content: state.content ? { assetId: state.content.assetId, selector: state.selector, trimDb: state.contentTrimDb } : null,
    set,
    setTrim,
  }), [state, muted, channelLevel, set, setTrim]);
}

export default useContentLevel;
