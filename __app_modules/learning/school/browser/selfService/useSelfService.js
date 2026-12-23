import { useSchoolCommandListener } from '../portal/useSchoolCommands.js';
import { useSchoolApi } from '../runtime/useSchoolApi.js';
/**
 * useSelfService — the locked wall panel's state machine (self-service access
 * codes design, §3).
 *
 * A child types a 6-digit code printed beside the lesson on their agenda; the
 * panel resolves it, offers the one action that lesson is at, runs it, and
 * goes back to the lock screen. This hook owns that whole cycle so the two
 * components below it (Keypad, LaunchCard) stay presentational and the flow is
 * testable without a DOM full of runners.
 *
 * FOUR RULES IT EXISTS TO HOLD
 *
 * 1. A BAD CODE IS NOT AN ERROR. `/resolve` answers 200 `{ok:false}` for an
 *    unknown, expired or revoked code, and the panel says "Try again." and
 *    stays live — no throttle, no lockout (D1: a fence to keep a child on
 *    task, not a vault). A NON-2xx is a different thing entirely — the backend
 *    is down, or `lifecycle.enabled` is false and the routers were never
 *    mounted — and gets the degraded sentence plus a retry. Collapsing the two
 *    would tell a child their good code was wrong.
 *
 * 2. NEVER A SILENT DEAD END. Every path that does not mount something ends on
 *    words with a way out. `/act` guarantees a non-blank sentence for every
 *    outcome (`RunSelfServiceAction#report`), so the panel's own fallbacks are
 *    last resorts, deliberately worded differently from the domain's so a
 *    fallback firing is VISIBLE rather than a silent near-duplicate.
 *
 * 3. ON-SCREEN WORK GOES OUT THROUGH `onLaunch`, NOT A PRIVATE MOUNT. That is
 *    SchoolApp's `onPortalLaunch` — the same callback the `school.launch`
 *    broadcast lands on, which routes into `start()` → `schoolApi.openSession`.
 *    Only that path opens a SchoolService sitting, and `PortalSurface.
 *    occupancy()` reads `SchoolService.activeSittings()`; a runner mounted any
 *    other way is invisible to DoNow's clobber protection, which would then
 *    interrupt a child mid-quiz.
 *
 * 4. A LATE RESPONSE MAY NOT REOPEN A CLOSED CARD. The idle timeout and the
 *    exit both close the panel while requests are still in flight; without the
 *    generation guard below, a `/act` resolving afterwards flips the panel back
 *    to a confirm with `card` already null, and the NEXT child answers "Did it
 *    print?" about someone else's worksheet.
 *
 * 5. NO QUESTION WAITS FOREVER. "Did it print?" carries a visible ~15s clock
 *    and resolves itself to YES when it runs out, and while it is up the
 *    PRINTER is polled so a jam or an empty tray is named rather than left for
 *    a child to adjudicate. This is rule 4's problem arriving by a different
 *    door: a child who simply walked away used to leave the panel parked on
 *    their question for the next child to answer. See
 *    `PRINT_CONFIRM_TIMEOUT_MS` / `PRINTER_POLL_MS` below for why it expires
 *    to yes, and why the poll can never become a precondition.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { rememberMount, settleMount, resumeMountAcknowledgements } from './mountAcknowledgements.js';
import { schoolLog } from "../schoolLog.js";

/** Neither a code problem nor the child's fault — say so, and offer a retry. */
// This has to fit in the keypad's one-line outage band above its retry
// control. A wrapped warning reaches into the keys on the Portal, where it
// reads as a broken button rather than an explanation.
// Matched WORD FOR WORD to the backend's `not_answering` copy
// (ResolveAccessCode.mjs). The same condition — the school computer is not
// answering — reaches a child either as that backend card or, when the request
// never completed, as this local fallback. Two sentences for one situation
// would read as two different faults at a wall panel a child cannot debug.
export const DEGRADED_SENTENCE = "The school computer isn't answering. Tell a grown-up.";
/** The whole failure path for a code (D1). */
export const TRY_AGAIN_SENTENCE = 'Try again.';

/**
 * A CODE TYPED DURING AN OUTAGE IS HELD, NOT REFUSED.
 *
 * A deploy takes the app away for under a minute, and in that window the
 * reverse proxy answers `/resolve` with a 502 (or the request never completes
 * at all). Nothing is wrong with the child's code: the request simply never
 * reached the school computer. Showing the outage sentence there taught a
 * child that typing the code was pointless, and he gave up twice.
 *
 * So a transport failure or a 5xx keeps the digits on the pad and says only
 * `WAITING_SENTENCE` — calm, no error words, no button to work out — while the
 * hook asks again on a backoff. The first answer the server gives is treated
 * exactly as if the child had just pressed submit: a card opens, an unknown
 * code plays its refusal. Past `OUTAGE_HOLD_MS` the panel stops asking and
 * says `PAUSED_SENTENCE`, still holding the digits, with a Try again that
 * sends them once more.
 *
 * A 4xx is NOT held. The server answered; it is either a code problem (which
 * arrives as a 200 anyway) or a deployment with the routers unmounted, and
 * waiting will not change either. Those keep the degraded sentence.
 */
export const WAITING_SENTENCE = 'One moment…';
/**
 * The quiet sign of life. A child looking at the same two words for a minute
 * cannot tell a panel that is still trying from one that froze; past
 * `STILL_TRYING_AFTER_MS` the band alternates between the two sentences every
 * `STILL_TRYING_EVERY_MS`. Text only — no spinner, no fading — per the kiosk
 * standard (no in-between states, no animated filter or opacity).
 */
export const STILL_TRYING_SENTENCE = 'Still trying…';
export const STILL_TRYING_AFTER_MS = 10_000;
export const STILL_TRYING_EVERY_MS = 5_000;
export const PAUSED_SENTENCE = 'Try again in a minute.';
/** Waits before each re-ask: 2s, 4s, 8s, then every `OUTAGE_RETRY_EVERY_MS`. */
export const OUTAGE_RETRY_DELAYS_MS = Object.freeze([2000, 4000, 8000]);
export const OUTAGE_RETRY_EVERY_MS = 10_000;
/** How long a held code keeps being re-asked before the panel pauses. */
export const OUTAGE_HOLD_MS = 120_000;

/** No response at all (status 0) or a 5xx: the request never got an answer. */
const isTransientFailure = (res) => {
  if (res?.ok) return false;
  const status = Number(res?.status);
  return !(status >= 400 && status < 500);
};

/**
 * The panel's OWN last-resort words, for the case `/act` answered without any.
 * `RunSelfServiceAction#report` promises that never happens ("A blank sentence
 * is the one thing a panel may never show"), so this should be unreachable —
 * and it is worded unlike anything the domain says ON PURPOSE. An earlier draft
 * mirrored the domain's debounce sentence byte for byte, which meant a fallback
 * firing was indistinguishable from the real thing and the duplicate could
 * drift unnoticed. If a child ever sees this, something upstream is wrong.
 */
export const NO_WORDS_SENTENCE = 'Something went wrong here. Tell a grown-up.';

/** Said when the printer reports a fault it did not give us words for. */
export const PRINTER_FAULT_SENTENCE = 'Something is wrong with the printer — tell a grown-up.';

export const DEFAULT_IDLE_TIMEOUT_SECONDS = 120;

/**
 * "DID IT PRINT?" MUST NOT WAIT FOREVER (rule 5).
 *
 * The panel used to ask and then sit there. A child who took their worksheet
 * and walked away left the wall screen parked on their question, which the
 * next child then answered about someone else's paper — the exact confusion
 * rule 4's generation guard exists to prevent, arriving by a different door.
 *
 * The clock clears an unattended panel after the printer accepts the job.
 * A timeout records no learner response and never requests a reprint.
 */
export const PRINT_CONFIRM_TIMEOUT_MS = 15000;

/**
 * How often the fill redraws. Fine enough to read as motion on a wall panel,
 * coarse enough that a locked kiosk is not re-rendering a card at 60Hz for
 * fifteen seconds.
 */
const PRINT_CONFIRM_TICK_MS = 250;

/**
 * ASK THE PRINTER, NOT ONLY THE CHILD.
 *
 * A seven-year-old is the wrong person to adjudicate a paper jam, and we can
 * do better than asking them — just not per-JOB. The laser printer is driven
 * fire-and-forget (JetDirect/9100): `printPdf` resolves on SEND, not on paper,
 * and a jam does not fail it on the real device. But printer-LEVEL state is
 * real and readable — IPP `printer-state` / `printer-state-reasons`, via
 * `ReadPrinterHealth` — so out-of-paper, jammed, cover-open and offline are
 * all knowable, just not attributable to one job. That is enough: when one
 * shows up while we are asking, we stop asking and say what is wrong.
 *
 * THE HARD RULE: THE QUESTION MAY NEVER DEPEND ON THIS. Every failure of the
 * poll — a 404 from a deployment with no printer wired, a network error, a
 * body with no verdict in it, a call that never comes back — leaves the plain
 * timer above running and the question on screen. Only an explicit
 * `healthy === false` changes anything. A broken status check must not strand
 * a child worse than before this existed.
 */
const PRINTER_POLL_MS = 3000;

/**
 * The `/act` outcome union — `RunSelfServiceAction.mjs:153-155`. Named here
 * because the panel branches on all six and a typo'd string silently takes the
 * wrong branch: an earlier test invented `'on_screen'` and `'issued'`, neither
 * of which exists, and passed while asserting nothing real.
 *
 * NOT importable from the use case today — it exports only the class.
 * Exporting this union from the backend would let a rename break both suites
 * at once; raised with the coordinator for Task 7.
 */
export const ACT_OUTCOMES = Object.freeze({
  DONE: 'done',
  DEBOUNCED: 'debounced',
  PENDING: 'pending',
  MOUNT: 'mount',
  REFUSED: 'refused',
  FAILED: 'failed',
});

/** Legacy v1 kinds whose outcome was inferred client-side as a print job. */
const PRINT_KINDS = new Set(['print', 'retry']);

/**
 * Is an `ok:false` refusal a BACKEND FAULT rather than a bad code?
 *
 * It matters because the two get different affordances: a fault gets a retry
 * button, a bad code does not (there is nothing to retry — type a better code).
 * `ResolveAccessCode` never throws; it catches its own lookup/resolve faults
 * and answers a 200 carrying `{ok:false}`, so HTTP status cannot tell them
 * apart and a fault would otherwise leave a child reading "isn't answering"
 * beside a keypad with no way forward.
 *
 * `reason` is the machine-readable discriminator and the ONLY thing consulted:
 * `unknown_code` | `expired` | `used_up` | `slow_down` | `not_answering`,
 * always present on a refusal card. An earlier draft matched the user-facing sentence instead, which meant
 * rewording the backend's copy for a child would silently remove this panel's
 * retry button — a dead end introduced by a typo.
 *
 * The default LEANS TOWARD FAULT: only the reasons that definitively mean "the
 * server is fine, the code is not" suppress the retry. Anything unrecognised or
 * absent gets one, because a spurious retry button costs a wasted tap while a
 * missing one is a dead end at a wall panel that has no other affordance.
 *
 * `used_up` AND `slow_down` JOINED THE LIST ON 2026-09-06, and each had to
 * arrive in the same change as the backend refusal that emits it. A code is now spent after a few opens; left
 * out of this set it would have been classified as an outage, so a child whose
 * code was simply finished would read "the school computer isn't answering"
 * beside a Retry button that could never work.
 *
 * `expired` JOINED ON 2026-10-19, with the backend refusal that names the day
 * an old agenda sheet is from. Same trap: left out, yesterday's paper would
 * have read as an outage.
 */
const CHILD_FIXABLE_REASONS = new Set(['unknown_code', 'expired', 'used_up', 'slow_down']);
const isBackendFault = (payload) => !CHILD_FIXABLE_REASONS.has(payload?.reason);

/**
 * Whether a child-fixable refusal has words worth printing under the slots.
 *
 * `unknown_code` does not: the NONONO animation already said "wrong code", and
 * "Try again." underneath is the same news twice. The others name something
 * the child can DO (fetch today's card, ask a grown-up, wait), which the
 * animation cannot say.
 */
const refusalHasWords = (payload) => payload?.reason !== 'unknown_code';

/**
 * What `onLaunch` (SchoolApp's `onPortalLaunch`) needs in order to route into a
 * runner, read off `/act`'s `effect`.
 *
 * `effect` is the ONLY place this information exists. `offeredActions` emits
 * the screen action with no `target` at all (`action('screen', 'Answer on the
 * screen')`), and `/act` has no top-level `target` — an earlier draft read one
 * and EVERY screen tap fell through to "nothing opens", which also meant
 * `openSession` never fired and DoNow's clobber protection stayed blind to
 * exactly the case this feature creates.
 */
function launchTarget(action, effect) {
  if (effect?.kind === 'bank' && effect.bankId) return { kind: 'bank', bankId: effect.bankId, sessionId: effect.sessionId ?? null };
  if (effect?.kind === 'companion' && effect.companionId) return {
    kind: 'companion', companionId: effect.companionId, presentation: effect.presentation ?? null,
    title: effect.title ?? null, parts: effect.parts ?? [], state: effect.state ?? {},
    participation: effect.participation ?? 'optional', learnerId: effect.learnerId ?? null,
  };
  // Copied by NAME, not spread: a grant only reaches SchoolApp if it is
  // listed here. The backend sends `{ ...target, programId, unitId,
  // learnerId }`, so a launcher's grant IS in the effect — and the reading
  // shelf's `bookGrant` was dropped on this line for exactly that reason,
  // leaving the card saying "Opening it here" over a `mount.refused`.
  if (effect?.kind === 'program') {
    return {
      kind: 'program', program: effect.programId ?? action.target ?? null,
      corpusId: effect.corpusId ?? null,
      // A flashcards program (the card ladder included) mounts by its deck and
      // its policy — dropped here until 2026-09-23, so a keypad code for the
      // card ladder resolved, offered "Open", and then refused to mount.
      deckId: effect.deckId ?? null,
      policy: effect.policy ?? null,
      // Language reels and the Rubik's cube mount on their own grants — the
      // same by-name drop would refuse them from a keypad code too.
      unitId: effect.unitId ?? null,
      reelId: effect.reelId ?? null,
      reelGrant: effect.reelGrant ?? null,
      courseId: effect.courseId ?? null,
      cubeGrant: effect.cubeGrant ?? null,
      studyGrant: effect.studyGrant ?? null,
      bookGrant: effect.bookGrant ?? null,
      // The after-school debrief mounts on its grant and the days it may write.
      debriefGrant: effect.debriefGrant ?? null,
      guidedGrant: effect.guidedGrant ?? null,
      gratitudeGrant: effect.gratitudeGrant ?? null,
      today: effect.today ?? null,
      lateDay: effect.lateDay ?? null,
      learnerId: effect.learnerId ?? null,
    };
  }
  return null;
}

/**
 * @param {object} args
 * @param {number} [args.idleTimeoutSeconds] - `selfService.idleTimeoutSeconds`.
 *   A wall panel left on one child's maths all afternoon is exactly what this
 *   exists for. `<= 0` disables it.
 * @param {(learnerId: string) => void} [args.claim] - soft-claim, so a mounted
 *   runner records against the right learner (the same claim the WS launch does).
 * @param {(target: object) => boolean|Promise<boolean>} [args.onLaunch] - rule 3.
 *   MUST report whether it actually mounted: anything other than `true` is
 *   treated as a miss and the child gets words instead of a bare keypad.
 */
export function useSelfService({
  idleTimeoutSeconds = DEFAULT_IDLE_TIMEOUT_SECONDS,
  claim = null,
  onLaunch = null,
  onCancelLaunch = null,
  // This panel's own identity, sent with every code so the backend's
  // wrong-code throttle can bucket per DEVICE. It cannot use `req.ip`: every
  // screen in the house reaches the backend through one reverse proxy, so an
  // IP names the proxy and would let the living-room screen throttle this one.
  deviceId = null,
  printConfirmTimeoutMs = PRINT_CONFIRM_TIMEOUT_MS,
  printerPollMs = PRINTER_POLL_MS,
} = {}) {
  const schoolApi = useSchoolApi();
  // 'keypad' is the lock screen; every other view is a card on top of it.
  const [view, setView] = useState('keypad');
  const [card, setCard] = useState(null);
  const [message, setMessage] = useState(null);   // shown on the keypad
  const [degraded, setDegraded] = useState(false);
  const [sentence, setSentence] = useState(null); // shown on the card
  const [printResults, setPrintResults] = useState(null);
  const [busy, setBusy] = useState(false);
  // Rule 5: how much of the "Did it print?" window is left, in ms. `null`
  // whenever the panel is not asking — the LaunchCard reads it as "draw no
  // clock", so the indicator can never be left over on another view.
  const [confirmRemainingMs, setConfirmRemainingMs] = useState(null);
  // The outage hold (see `WAITING_SENTENCE`). `heldCode` is the code the pad
  // keeps showing; `waiting` is 'retrying' while the hook is still asking and
  // 'paused' once the window has run out. `rejectToken` bumps when a HELD code
  // finally comes back refused, so the keypad can play the refusal it would
  // have played had the server answered the first time.
  const [heldCode, setHeldCode] = useState(null);
  const [waiting, setWaiting] = useState(null);
  const [rejectToken, setRejectToken] = useState(0);
  const holdRef = useRef(null);
  // The hold whose re-ask currently owns the work slot, if any.
  const heldSlotRef = useRef(null);
  // The code stays valid across an exit or a timeout — nothing here revokes
  // it, so the child can simply type it again.
  const codeRef = useRef(null);
  // The learner a resolved card named, held back until the child confirms it is
  // them. Never claimed from here directly — `confirmIdentity` below is the one
  // place it is spent, so a card that is abandoned claims nobody.
  const pendingLearnerRef = useRef(null);
  const lastTriedRef = useRef(null);
  // Rule 4. Bumped by every return-to-lock; an in-flight request whose
  // generation has moved on drops its answer on the floor.
  const genRef = useRef(0);
  useEffect(() => {
    resumeMountAcknowledgements();
    return () => {
      genRef.current += 1;
      clearTimeout(holdRef.current?.timer);
      holdRef.current = null;
    };
  }, []);
  // The double-tap guard has to be a REF, not the `busy` state. Two taps on a
  // wall panel land as two synchronous handler calls in the same React batch,
  // so both read the same stale `busy === false` and both fire. Only a ref
  // written synchronously closes that window. (`busy` remains, for disabling
  // the buttons visually.)
  const workRef = useRef(false);

  /** Claim the single in-flight slot. `false` means someone else has it. */
  const beginWork = useCallback(() => {
    if (workRef.current) return false;
    workRef.current = true;
    setBusy(true);
    return true;
  }, []);

  const endWork = useCallback(() => {
    workRef.current = false;
    setBusy(false);
  }, []);

  /** Let go of a held code: no more re-asking, nothing left on the pad. */
  const releaseHold = useCallback(() => {
    clearTimeout(holdRef.current?.timer);
    // A re-ask in flight holds the work slot. The hold it belongs to is being
    // let go, so the slot goes with it — otherwise the next code typed comes
    // back `skipped` and is silently lost. The abandoned re-ask's own
    // `finally` sees it no longer owns the slot and leaves it alone.
    if (heldSlotRef.current && heldSlotRef.current === holdRef.current) {
      heldSlotRef.current = null;
      workRef.current = false;
    }
    holdRef.current = null;
    setHeldCode(null);
    setWaiting(null);
  }, []);

  const toLock = useCallback(() => {
    onCancelLaunch?.();
    genRef.current += 1;
    releaseHold();
    workRef.current = false;
    setView('keypad');
    setCard(null);
    setSentence(null);
    setPrintResults(null);
    setMessage(null);
    setDegraded(false);
    setBusy(false);
    codeRef.current = null;
    // A child who walked away from "Is this you?" — or hit Escape, or timed
    // out — claimed nobody, and must not be claimable later either. Cleared
    // with everything else the card was holding.
    pendingLearnerRef.current = null;
  }, [onCancelLaunch, releaseHold]);


  /** Land on words with a Done. The ending every non-mounting path shares. */
  const say = useCallback((words, results = null) => {
    setPrintResults(results);
    setSentence(words && String(words).trim() ? words : NO_WORDS_SENTENCE);
    setView('sentence');
  }, []);

  const runAction = useCallback(async (action, { entry = null } = {}) => {
    if (!action) return;
    if (action.kind === 'exit') { toLock(); return; }
    if (!beginWork()) return;   // second tap of a double-tap

    const gen = genRef.current;
    schoolLog.selfService('action.run', { kind: action.kind });
    const res = await schoolApi.selfServiceAct({ code: codeRef.current, action: action.kind });
    if (genRef.current !== gen) {
      if (res.data?.mountProtocol === 1 && rememberMount(res.data)) void settleMount(res.data.mountReceipt, false);
      return;
    }
    endWork();

    if (!res.ok || !res.data) {
      schoolLog.selfServiceError('act.failed', { kind: action.kind, status: res.status });
      say(DEGRADED_SENTENCE);
      return;
    }
    // The real wire shape (`RunSelfServiceAction`): no top-level `target`.
    const { outcome, sentence: said, effect, transition = null } = res.data;

    // MOUNT IS DECIDED BY THE OUTCOME, NEVER BY THE ACTION KIND.
    //
    // `program` used to imply "opens here", and gating on the kind was safe
    // while every program was local. It is not any more: a surface program
    // dispatches through `launcher.launch()` and answers `done` (or `pending`,
    // or a refusal), with an effect that deliberately carries NO `kind`. A
    // kind-gated branch would have mounted a language runner on this panel at
    // the same moment the garage kiosk started — two things running, neither
    // of them the one asked for. Only the backend knows whether a program is
    // local (`IProgramLauncher.surface`), and `outcome: 'mount'` is how it
    // says so.
    if (outcome === ACT_OUTCOMES.MOUNT) {
      const receipt = res.data.mountProtocol === 1 ? res.data.mountReceipt : null;
      if (res.data.mountProtocol === 1 && !rememberMount(res.data)) {
        say('That opening timed out. Try your code again.'); return;
      }
      // The launch-card entry the child tapped (card ladder: dictation,
      // review, today) rides to the program as where to open (owner 2026-11-06).
      const target = launchTarget(action, effect);
      const mountTarget = target && entry ? { ...target, entry } : target;
      if (!mountTarget || !onLaunch) {
        if (receipt) void settleMount(receipt, false);
        schoolLog.selfServiceError('mount.no-target', {
          kind: action.kind, effectKind: effect?.kind ?? null,
        });
        say(said);
        return;
      }
      // Do NOT close the card until the mount is CONFIRMED. `onPortalLaunch`
      // is inert on a miss (an unknown bankId, no loaded course), and closing
      // first left the child staring at a bare keypad with no message —
      // "a screen nobody is watching" is sound reasoning for a broadcast and
      // wrong for a child who just pressed the button. Anything but an
      // explicit `true` counts as a miss, so a callback that forgets to report
      // still fails toward words.
      let mounted = false;
      try { mounted = await onLaunch(mountTarget); } catch { /* a rejected launch releases the reservation */ }
      // Settlement survives expected route unmount and precedes the UI generation fence.
      if (receipt) void settleMount(receipt, mounted === true);
      if (genRef.current !== gen) return; // rule 4
      if (mounted !== true) {
        schoolLog.selfServiceError('mount.refused', { kind: action.kind, target: mountTarget.kind });
        say(said);
        return;
      }
      toLock();
      return;
    }

    if (transition === 'confirm-print') {
      setView('confirm');
      return;
    }

    if (transition === 'close') {
      toLock();
      return;
    }

    if (action.kind === 'print' && Array.isArray(effect?.results) && effect.results.length > 0) {
      say(said, effect.results);
      return;
    }

    // During the additive rollout an old backend has no `transition`, so keep
    // the previous inference only for that wire shape. V2 decides the next UI
    // state server-side from what ACTUALLY happened, which matters for a
    // remediation action whose stable kind is `retry` but whose operation may
    // be screen, play or launch rather than print.
    if (transition === null && PRINT_KINDS.has(action.kind)) {
      if (outcome === ACT_OUTCOMES.DEBOUNCED) {
        // The debounce must be RENDERED, not swallowed: inside its cooldown
        // `IssueDocument` answers with an empty message — silence written for
        // thermal slips, which on a screen is a child tapping a button and
        // nothing happening. `#report` turns it into words; show them.
        schoolLog.selfService('print.debounced', { kind: action.kind });
        say(said);
        return;
      }
      // Only a `done` print actually produced a sheet. `refused` ("That one is
      // finished") and `failed` ("The printer did not answer") both arrive
      // carrying the sentence that explains them — asking "Did it print?"
      // instead DISCARDS it and loops the child through reprints of a sheet
      // that was never coming.
      if (outcome !== ACT_OUTCOMES.DONE) {
        schoolLog.selfService('print.unfulfilled', { kind: action.kind, outcome: outcome ?? null });
        say(said);
        return;
      }
      setView('confirm');
      return;
    }

    if (PRINT_KINDS.has(action.kind) && outcome === ACT_OUTCOMES.DEBOUNCED) {
      schoolLog.selfService('print.debounced', { kind: action.kind });
    } else if (PRINT_KINDS.has(action.kind) && outcome !== ACT_OUTCOMES.DONE) {
      schoolLog.selfService('print.unfulfilled', { kind: action.kind, outcome: outcome ?? null });
    }

    // Everything else — play, launch, a DISPATCHED program, every refusal —
    // ends on the sentence, verbatim. It is the only thing that knows whether
    // a grown-up has to say yes first, or which room the work just started in.
    say(said);
  }, [beginWork, endWork, onLaunch, say, toLock, schoolApi]);

  /**
   * Everything after `/resolve` answers — shared by a fresh submit and by a
   * held code whose server has come back, so the second really does behave as
   * if the child had just pressed submit. `origin` is 'submit' or 'held'.
   */
  const applyAnswer = useCallback(async (code, res, origin) => {
    // Rule 1: a transport/lifecycle failure is NOT a wrong code.
    if (!res.ok || !res.data) {
      setDegraded(true);
      setMessage(DEGRADED_SENTENCE);
      schoolLog.selfServiceError('resolve.failed', { status: res.status, ...(origin === 'held' ? { held: true } : {}) });
      return { resolved: false, sentence: DEGRADED_SENTENCE, degraded: true };
    }
    // `ok` is the ONLY thing separating a REFUSAL (bad code — stay on the
    // keypad) from a REAL CARD that simply has no buttons (`served`,
    // `locked`). Both arrive as a 200 with an empty-ish body, and reading a
    // `served` card as a refusal would tell a child who finished their maths
    // that they typed the code wrong.
    if (res.data.ok === false) {
      const faulted = isBackendFault(res.data);
      setDegraded(faulted);
      // The keypad prints whatever lands in `message`, so a plain wrong code
      // leaves it empty — the slots have already said it.
      setMessage(faulted || refusalHasWords(res.data) ? (res.data.sentence || TRY_AGAIN_SENTENCE) : null);
      if (faulted) {
        schoolLog.selfServiceError('resolve.failed', {
          status: res.status, inBody: true, reason: res.data.reason ?? null,
        });
      } else {
        schoolLog.selfService('code.rejected', { status: res.status, reason: res.data.reason ?? null });
        // A held code's refusal arrives after the keypad's own await has long
        // returned, so it cannot read the verdict: tell it to play the refusal.
        if (origin === 'held') setRejectToken((n) => n + 1);
      }
      return { resolved: false, sentence: res.data.sentence || TRY_AGAIN_SENTENCE, degraded: faulted };
    }

    codeRef.current = code;
    setDegraded(false);
    setMessage(null);
    setCard(res.data);
    setSentence(null);
    setPrintResults(null);
    schoolLog.selfService('code.resolved', { subject: res.data.subject ?? null });
    const learnerId = res.data.learnerId
      ?? (typeof res.data.learner === 'string' ? res.data.learner : res.data.learner?.id)
      ?? null;

    // AHEAD OF THE CLAIM, NOT AFTER IT. `claim` is what makes everything that
    // follows record against this learner — a runner, the shelf mount, the
    // day's history — so confirming afterwards would attribute the work first
    // and ask about it second. The card is rendered either way; what waits is
    // the identity, and therefore the writing.
    if (res.data.presentation?.confirmIdentity && learnerId) {
      pendingLearnerRef.current = learnerId;
      setView('identity');
      schoolLog.selfService('identity.asked', { userId: learnerId });
      return { resolved: true, sentence: null, degraded: false };
    }

    setView('card');
    // Claim so a runner mounted from this card records against the learner the
    // code named — the same soft-claim `useSchoolLaunch` performs. A valid
    // contextual card confirms that identity; the keypad itself stays
    // anonymous.
    if (learnerId && claim) claim(learnerId);
    // Use this response's action and the code installed above, never a card
    // captured before React has committed the resolve. The server still owns
    // authorization and grant issuance through the normal /act path.
    const readingAction = res.data.presentation?.openImmediately
      ? res.data.actions?.find(action => action.kind !== 'exit')
      : res.data.actions?.find(action => action.kind === 'program' && action.target === 'book-log');
    if (readingAction) await runAction(readingAction);
    return { resolved: true, sentence: null, degraded: false };
  }, [claim, runAction]);


  /**
   * One re-ask of the held code. Runs on the hold's timer, never on a tap, so
   * it takes the work slot WITHOUT flipping `busy`: the pad must stay on
   * "One moment…" rather than blinking to "Checking code…" every few seconds.
   */
  const askHeldRef = useRef(null);
  const scheduleHeld = useCallback((hold) => {
    const elapsed = Date.now() - hold.startedAt;
    if (elapsed >= OUTAGE_HOLD_MS) {
      hold.timer = null;
      setWaiting('paused');
      schoolLog.selfService('resolve.hold-paused', { attempts: hold.attempt, waitedMs: elapsed });
      return;
    }
    const delay = Math.min(OUTAGE_RETRY_DELAYS_MS[hold.attempt] ?? OUTAGE_RETRY_EVERY_MS, OUTAGE_HOLD_MS - elapsed);
    hold.attempt += 1;
    hold.timer = setTimeout(() => askHeldRef.current?.(hold), delay);
  }, []);

  const askHeld = useCallback(async (hold) => {
    if (holdRef.current !== hold || hold.inFlight) return;
    if (workRef.current) { hold.timer = setTimeout(() => askHeldRef.current?.(hold), 1000); return; }
    workRef.current = true;
    heldSlotRef.current = hold;
    hold.inFlight = true;
    hold.timer = null;
    const gen = genRef.current;
    let res;
    try {
      res = await schoolApi.selfServiceResolve(hold.code, deviceId);
    } catch {
      // `schoolApi` promises never to throw; one that does is still "no
      // answer", and must not end the hold with the pad stuck on its words.
      res = { ok: false, status: 0, data: null };
    } finally {
      hold.inFlight = false;
      if (heldSlotRef.current === hold) {
        heldSlotRef.current = null;
        workRef.current = false;
      }
    }
    if (genRef.current !== gen || holdRef.current !== hold) return; // let go meanwhile
    if (isTransientFailure(res)) {
      schoolLog.selfService('resolve.held-retry', { attempt: hold.attempt, status: res?.status ?? null });
      scheduleHeld(hold);
      return;
    }
    holdRef.current = null;
    setHeldCode(null);
    setWaiting(null);
    schoolLog.selfService('resolve.recovered', { attempts: hold.attempt, waitedMs: Date.now() - hold.startedAt });
    await applyAnswer(hold.code, res, 'held');
  }, [applyAnswer, deviceId, scheduleHeld, schoolApi]);
  askHeldRef.current = askHeld;

  /** Start holding `code` through an outage (see `WAITING_SENTENCE`). */
  const holdCode = useCallback((code) => {
    clearTimeout(holdRef.current?.timer);
    const hold = { code, startedAt: Date.now(), attempt: 0, timer: null, inFlight: false };
    holdRef.current = hold;
    setHeldCode(code);
    setWaiting('retrying');
    setDegraded(false);
    setMessage(null);
    scheduleHeld(hold);
  }, [scheduleHeld]);

  /**
   * @param {string} code
   * @param {{hold?: boolean}} [opts] - `hold` (the keypad's submit) keeps the
   *   code through an outage. The print recompute passes `false`: its answer
   *   lands on a card, where a held keypad would be invisible.
   */
  const resolveCode = useCallback(async (code, { hold = true } = {}) => {
    if (!code) return { resolved: false, sentence: null };
    if (!beginWork()) return { resolved: false, sentence: null, skipped: true };
    const gen = genRef.current;
    lastTriedRef.current = code;
    const res = await schoolApi.selfServiceResolve(code, deviceId);
    if (genRef.current !== gen) return { resolved: false, sentence: null, skipped: true }; // rule 4
    endWork();
    if (hold && isTransientFailure(res)) {
      schoolLog.selfServiceError('resolve.failed', { status: res?.status ?? null, holding: true });
      holdCode(code);
      return { resolved: false, sentence: null, degraded: true, held: true };
    }
    return applyAnswer(code, res, 'submit');
  }, [applyAnswer, beginWork, deviceId, endWork, holdCode, schoolApi]);

  /**
   * @returns {Promise<{resolved: boolean, sentence: string|null, skipped?: boolean, degraded?: boolean, held?: boolean}>}
   * — `confirmPrint` needs to tell three cases apart: a card opened, the
   * resolve failed, and `skipped` (a second tap that never made a request at
   * all, which must change nothing on screen).
   *
   * The KEYPAD reads `degraded` off this too, and it has to come back on the
   * verdict rather than be read off the hook's state: the keypad's own await
   * resumes in the microtask right after this one, with no guarantee React has
   * flushed `setDegraded` yet, so a stale read would play the wrong-code
   * animation over a backend outage — telling a child their good code was
   * wrong, which is the one thing rule 1 exists to prevent. A held code comes
   * back `degraded` for the same reason: no animation.
   */
  const submit = useCallback((code) => resolveCode(code), [resolveCode]);

  /**
   * The degraded retry — the same code, not a fresh typing exercise. From a
   * PAUSED hold it re-opens the window on the held code in place, so the pad
   * goes straight back to "One moment…" with the digits still showing.
   */
  const retry = useCallback(() => {
    const hold = holdRef.current;
    if (hold) {
      // Still asking on its own, or a re-ask is already out: a second tap
      // must not fork a second retry chain.
      if (hold.timer || hold.inFlight) return undefined;
      schoolLog.selfService('resolve.hold-retried', { attempts: hold.attempt });
      hold.startedAt = Date.now();
      hold.attempt = 0;
      setWaiting('retrying');
      return askHeld(hold);
    }
    return submit(lastTriedRef.current);
  }, [askHeld, submit]);

  /** Clear, or the first digit of a different code: the held one is let go. */
  const dropHeld = useCallback((reason = 'clear') => {
    if (!holdRef.current) return;
    schoolLog.selfService('resolve.hold-dropped', { reason, attempts: holdRef.current.attempt });
    releaseHold();
  }, [releaseHold]);

  /**
   * "Yes, that's me." The claim that `submit` held back.
   *
   * Deliberately the ONLY caller of `claim` on the confirm path: a child who
   * walks away from the question, or taps "not me", leaves the panel having
   * recorded nothing against anyone. That is the whole value of asking BEFORE
   * claiming rather than after.
   */
  const confirmIdentity = useCallback(async () => {
    const learnerId = pendingLearnerRef.current;
    if (!learnerId) return;
    pendingLearnerRef.current = null;
    if (learnerId && claim) claim(learnerId);
    schoolLog.selfService('identity.confirmed', { userId: learnerId ?? null });
    setView('card');
    const readingAction = card?.presentation?.openImmediately
      ? card?.actions?.find(action => action.kind !== 'exit')
      : card?.actions?.find(action => action.kind === 'program' && action.target === 'book-log');
    if (readingAction) await runAction(readingAction);
  }, [claim, card, runAction]);

  /**
   * "No." Back to the keypad with nothing claimed and nothing opened — and
   * logged, because a child saying "that is not me" at a shared panel is the
   * one signal this system can get about a code in the wrong hands.
   */
  const denyIdentity = useCallback(() => {
    const learnerId = pendingLearnerRef.current;
    pendingLearnerRef.current = null;
    schoolLog.selfService('identity.denied', { userId: learnerId ?? null });
    toLock();
  }, [toLock]);

  /**
   * "Did it print?" — Yes closes the interaction, No offers it again.
   *
   * No RE-RESOLVES rather than relabelling a button. The session has moved to
   * `issued` by now, so the domain's recomputed card supplies its own reprint
   * wording. That is D8's "the card offers one action and recomputes", and it
   * keeps `offeredActions` the single authority on every label.
   */
  const confirmPrint = useCallback(async (printed) => {
    if (workRef.current) return;   // a recompute is already running
    if (printed) {
      schoolLog.selfService('print.confirmed', {});
      toLock();
      return;
    }
    const gen = genRef.current;
    schoolLog.selfService('print.retried', {});
    // NOTE: the work lock is taken by `submit`, not here — taking it in both
    // would deadlock the recompute against itself.
    const { resolved, skipped, sentence: said } = await resolveCode(codeRef.current, { hold: false });
    if (skipped) return;
    if (genRef.current !== gen) return; // rule 4
    // A recompute that failed must not strand the child on a confirm whose
    // question has already been answered: `message`/`degraded` are keypad-only
    // state and would be invisible from here.
    if (!resolved) say(said ?? DEGRADED_SENTENCE);
  }, [say, resolveCode, toLock]);

  // Keep the timer stable when the host replaces its cancel callback.
  const lockRef = useRef(toLock);
  lockRef.current = toLock;
  const sayRef = useRef(say);
  sayRef.current = say;

  /**
   * Rule 5, the clock. Armed ONLY on the confirm view, so it can neither
   * outlive the question nor fire against a panel that has moved on: leaving
   * this view (a tap, the Escape key, the idle timeout, an unmount) runs the
   * cleanup, and the work guard covers the remaining
   * race where a tap and the expiry land in the same tick.
   */
  useEffect(() => {
    if (view !== 'confirm') {
      setConfirmRemainingMs(null);
      return undefined;
    }
    const total = Number(printConfirmTimeoutMs);
    // `<= 0` disables the clock entirely — the old wait-forever behaviour,
    // kept reachable for a deployment that wants it, and for tests that are
    // asserting something other than the timeout.
    if (!Number.isFinite(total) || total <= 0) {
      setConfirmRemainingMs(null);
      return undefined;
    }
    const startedAt = Date.now();
    setConfirmRemainingMs(total);
    const timer = setInterval(() => {
      const left = Math.max(0, total - (Date.now() - startedAt));
      setConfirmRemainingMs(left);
      if (left > 0) return;
      clearInterval(timer);
      if (workRef.current) return;
      schoolLog.selfService('print.confirm-timeout', { timeoutMs: total });
      lockRef.current();
    }, PRINT_CONFIRM_TICK_MS);
    return () => clearInterval(timer);
  }, [view, printConfirmTimeoutMs]);

  /**
   * Rule 5, the printer. Polled only while the question is up, and structured
   * so that EVERY way this can go wrong is a no-op: a rejected promise, a
   * non-2xx, a body without a verdict, a response that arrives after the view
   * changed. Only `healthy === false` — the backend explicitly saying the
   * hardware is stopped — moves the child off the question, and it moves them
   * onto words with a Done rather than another decision to make.
   */
  useEffect(() => {
    if (view !== 'confirm') return undefined;
    const ms = Number(printerPollMs);
    if (!Number.isFinite(ms) || ms <= 0) return undefined;
    let cancelled = false;
    const check = async () => {
      let res = null;
      try {
        res = await schoolApi.selfServicePrinterStatus();
      } catch {
        // `schoolApi` already promises never to throw; this is belt and
        // braces for a mocked/patched client that does. Silence is correct:
        // not knowing is not the same as knowing something is wrong.
        return;
      }
      if (cancelled) return;
      if (!res?.ok || res.data?.healthy !== false) return;
      schoolLog.selfServiceError('printer.fault', {
        state: res.data.state ?? null,
        reason: res.data.reason ?? null,
      });
      sayRef.current(res.data.sentence || PRINTER_FAULT_SENTENCE);
    };
    check();
    const timer = setInterval(check, ms);
    return () => { cancelled = true; clearInterval(timer); };
  }, [view, printerPollMs, schoolApi]);

  // Idle timeout. Armed only while a card is open — the lock screen IS the
  // resting state, so there is nothing to time out to from there.
  useEffect(() => {
    if (view === 'keypad') return undefined;
    const ms = Number(idleTimeoutSeconds) * 1000;
    if (!Number.isFinite(ms) || ms <= 0) return undefined;
    const timer = setTimeout(() => {
      schoolLog.selfService('idle.timeout', { view });
      toLock();
    }, ms);
    return () => clearTimeout(timer);
  }, [view, idleTimeoutSeconds, toLock]);

  // Escape → lock screen. DELIBERATELY does not preventDefault or stop
  // propagation, and is not even bound while the panel is idle: `portal.yml`
  // maps idle escape to `reload`, the kiosk's only refresh affordance since
  // the kiosk app's WebView has no address bar. Swallowing it would strand the panel on a bad
  // deploy with no way to pick up the next one.
  useSchoolCommandListener((e) => {
if (view === 'keypad') return undefined;
 if (e.key === 'Escape') toLock();
});

  /**
   * The first digit of the next code. A refusal's sentence captions the code
   * it refused, so it goes for good here — backspacing back to an empty pad is
   * still the next attempt, and must not bring the old words back. An outage
   * message stays: its retry button is the way out, and typing is not.
   */
  const startEntry = useCallback(() => {
    // A different code has begun: a held one that had paused is let go.
    if (holdRef.current) dropHeld('new-entry');
    if (degraded) return;
    setMessage(null);
  }, [degraded, dropHeld]);

  /**
   * THE TOUCH EQUIVALENT OF THAT ESCAPE KEY.
   *
   * The note above is about a keyboard the wall panel does not have: the
   * kiosk app shows no address bar, lock mode draws no header (so not even SchoolApp's apple,
   * which is the reload affordance everywhere else), and the keypad is the
   * resting state — so a panel left on a stale bundle had nothing to tap. The
   * Keypad wires this to a Clear pressed on an ALREADY-EMPTY entry: the second
   * tap of a double Clear, or a deliberate one on an idle screen. Neither costs
   * a child anything (there is nothing typed to lose, and a reload lands back
   * on this same keypad), and it needs no code, no gesture and no grown-up.
   */
  const reload = useCallback(() => {
    schoolLog.selfService('keypad.reload', {});
    window.location.reload();
  }, []);

  return {
    view, card, message, degraded, sentence, printResults, busy,
    // Rule 5's clock, for the card to draw. `confirmTotalMs` rides along so
    // the card can compute a fraction without importing the constant and
    // without any chance of the two disagreeing about the window.
    confirmRemainingMs,
    confirmTotalMs: confirmRemainingMs === null ? null : Number(printConfirmTimeoutMs),
    submit, retry, runAction, confirmPrint, confirmIdentity, denyIdentity, exit: toLock, reload, startEntry,
    // The outage hold (see `WAITING_SENTENCE`).
    heldCode, waiting, dropHeld, rejectToken,
  };
}

export default useSelfService;
