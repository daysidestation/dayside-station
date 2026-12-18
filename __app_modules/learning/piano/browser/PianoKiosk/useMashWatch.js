import { useEffect, useMemo, useRef, useState } from 'react';
import getLogger from '../../../../../frontend/src/lib/logging/Logger.js';
import { createHumanNoteClassifier } from './humanNoteClassifier.js';
import { createMashDetector } from '../../portable/mash/mashDetector.mjs';
import { parseMashConfig } from '../../portable/mash/mashConfig.mjs';
import { createMashRunner, createMuteController } from '../../portable/mash/mashActions.mjs';

let _logger;
const logger = () => (_logger ||= getLogger().child({ component: 'piano-mash' }));

/**
 * useMashWatch — shell-level key-mash watch (spec 2026-12-18). One detector per
 * kiosk, fed by the note tap through its OWN human-note classifier, so the
 * piano's rhythm/accompaniment/clockwork notes never read as mashing. Runs on
 * every screen. The `mashing:` config block decides what a burst does.
 *
 * Seams (all optional except subscribe) keep it testable and let the shell wire
 * the real things: `sendLocalControl(on)`, `outputConnected`, `goHome()`,
 * `friction(kind)`, `notify(payload)`, and `context()` (screen/mode + learner).
 *
 * @returns {{ toast: string|null }} the message to show, if any.
 */
export function useMashWatch({
  subscribe, mashing, learnerId = null, sendLocalControl = null, outputConnected = true,
  goHome = null, friction = null, notify = null, context = () => ({}), now = Date.now,
}) {
  const [toast, setToast] = useState(null);
  // Keyed on content, not identity: a re-render that hands over an equal config
  // must not rebuild the detector (it would forget the burst count).
  const mashingKey = JSON.stringify(mashing ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- mashingKey is the content of `mashing`
  const cfg = useMemo(() => parseMashConfig(mashing, { learnerId }), [mashingKey, learnerId]);
  const seams = useRef({});
  seams.current = { sendLocalControl, goHome, friction, notify, context, learnerId };
  const muteRef = useRef(null);
  const lastNotifyRef = useRef(-Infinity);

  if (!muteRef.current) {
    muteRef.current = createMuteController({
      setLocalControl: (on) => seams.current.sendLocalControl?.(on) ?? false,
      logger: { info: (e, d) => logger().info(e, d), warn: (e, d) => logger().warn(e, d) },
    });
  }

  // Restore the piano's own sound whenever the link returns, and always on unmount.
  useEffect(() => { if (outputConnected) muteRef.current.onLinkUp(); }, [outputConnected]);
  useEffect(() => () => muteRef.current.dispose(), []);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!cfg || typeof subscribe !== 'function') return undefined;
    if (cfg.issues.length) logger().warn('piano.mash.config-issues', { issues: cfg.issues });
    const detector = createMashDetector({ ...cfg.detect, escalation: cfg.escalation });
    const classifier = createHumanNoteClassifier();
    const runner = createMashRunner({
      logger: { warn: (e, d) => logger().warn(e, d) },
      handlers: {
        log: (_a, burst, ctx) => logger().info('piano.mash.burst', { ...burst, ...ctx }),
        toast: (a) => setToast(a.message),
        mute: (a) => { muteRef.current.mute(a.seconds); },
        friction: (_a, _b, ctx) => seams.current.friction?.('piano-mash', ctx),
        home: (_a, _b, ctx) => {
          logger().info('piano.mash.home', { left: ctx.screen, learner: ctx.learner });
          seams.current.goHome?.();
        },
        notify: (a, burst, ctx) => {
          const t = now();
          if (t - lastNotifyRef.current < a.cooldownMinutes * 60000) {
            logger().info('piano.mash.notify-cooldown', { cooldownMinutes: a.cooldownMinutes });
            return;
          }
          lastNotifyRef.current = t;
          return seams.current.notify?.({ ...ctx, kind: burst.kind, keys: burst.keys, rate: burst.rate, burst: burst.burst });
        },
      },
    });
    const unsubscribe = subscribe((raw) => {
      if (!raw) return;
      const at = Number.isFinite(raw.time) ? raw.time : now();
      if (raw.type === 'note_on' && raw.velocity > 0) {
        const verdict = classifier.classify({ ...raw, time: at });
        if (!verdict.human) return;
        const burst = detector.noteOn({ midi: raw.note, velocity: raw.velocity, at });
        if (burst) {
          const s = seams.current;
          runner.run(burst, cfg, { learner: s.learnerId ?? 'guest', ...s.context() });
        }
      } else if (raw.type === 'note_off' || raw.type === 'note_on') {
        detector.noteOff({ midi: raw.note });
      }
    });
    return () => unsubscribe?.();
  }, [cfg, subscribe, now]);

  return { toast };
}

export default useMashWatch;
