# Governance Audio-Duck Cues

How the fitness player plays a short sound effect and momentarily lowers the
workout video's volume (without pausing it) when the governance engine signals a
key challenge/lock moment, then restores the volume the instant the sound ends.

This document covers the **mechanism** — the descriptor pipeline, the dedupe
model, the duck/restore lifecycle, and the edge cases. For the **config** (the
`governance.audio_cues` YAML block, triggers, and `duck_to` semantics) see
[`governance-engine.md` → Audio Cues](./governance-engine.md#audio-cues).

## Related code

- `__app_modules/wellness/fitness/browser/hooks/fitness/GovernanceEngine.js` — parses cues, computes the descriptor
- `__app_modules/wellness/fitness/browser/player/hooks/useGovernanceAudioDuck.js` — plays the SFX, drives the duck
- `__app_modules/wellness/fitness/browser/audio/fitnessCues.js` — plays a cue as an asset of the audio mix
- `__capabilities/audio-mix/browser/runtime/ducks.js` — holds the active ducks for every channel
- `__app_modules/wellness/fitness/browser/player/FitnessPlayer.jsx` — wires the hook in
- `__app_modules/wellness/fitness/browser/hooks/fitness/GovernanceEngine.audioDuck.test.js` — engine-side unit coverage
- `__app_modules/wellness/fitness/browser/player/hooks/useGovernanceAudioDuck.test.jsx` — hook-side unit coverage


---

## Architecture

The engine is the **decider** and the hook is the **executor**. The two
communicate through a cue-event descriptor on the composed governance
state — the engine never touches a media element, and the hook never inspects
challenge logic.

```
GovernanceEngine.evaluate()
      ↓
_computeAudioDuck(challengeSnapshot)        ← decides WHICH cue (if any)
      ↓  returns { cueId, trigger, sound, duckTo, volume, token } | null
composedState.audioDuck                      ← cue event; null = no new event
      ↓
FitnessPlayer  →  useGovernanceAudioDuck({ audioDuck, suppress, suppressCycle, itemKey })
      ↓
  • play:    playFitnessCue('governance.<cueId>') on the shared cue element
  • stop:    aborts the cue (suppression, item change, newer token, unmount)
      ↓
audio mix  →  dips every playing channel by the asset's declared duck, and
              lifts on end, error, stop or its time limit
```

---

## The descriptor (`_computeAudioDuck`)

`GovernanceEngine._computeAudioDuck(challengeSnapshot)` returns either `null` or:

```js
{ cueId, trigger, sound, duckTo, volume, token }
```

The descriptor is computed from the current phase and challenge snapshot and
exposed as `composedState.audioDuck`. Zone/HR cues use stable stage tokens;
cycle start/end/fail are snapshot edges, and cycle hurry is an event gated by an
8-second cooldown. Those cycle descriptors can be followed by `null` on the next
tick even while their sound is playing. **Null means no new cue this tick**, not
cancellation. The hook owns playback through completion and dedupes by `token`.
The `trigger` identifies the cue's channel so recovery can cancel only cycle
cues even after their event descriptor has disappeared.

### Priority order

1. **`governance_warning`** — if `phase === 'warning'` (grace period before a
   lock), the warning cue wins over any challenge cue. An impending lock is the
   most important thing to signal.
2. **Base HR hard lock** — `phase === 'locked'` emits no cues; the lock overlay
   owns its audio. The player explicitly suppresses an ongoing governance cue.
3. **Cycle challenges** — map lifecycle edges to `cycle_start`, `cycle_end`, and
   `cycle_fail`; below-red RPM with depleted health can emit `cycle_hurry`.
   While `sensorUnavailable`, skip cycle cue resolution without consuming hurry
   cooldown. Base HR warning keeps precedence during that same recovery.
4. **`challenge_complete`** — status `success`, or `actualCount >= requiredCount`
   (falls back to nonempty `metUsers` and empty `missingUsers`).
5. **`challenge_remaining`** ("hurry") — status `pending` and
   `remainingSeconds <= thresholdSeconds`. Only fires while the challenge is
   still **unsatisfied** (a met challenge won't lock, so it stays silent).
6. **`challenge_start`** — pending and not yet in the hurry window.

Zone challenge **failure** has no cue: the lock screen (which pauses the video)
already covers it.

### The `token` — the dedupe key

`token` makes "fire exactly once per occurrence" possible even though the
descriptor is recomputed on every tick and persists across the whole threshold
window. Token shapes:

| Trigger | Token | Re-fires when |
|---|---|---|
| `governance_warning` | `${cueId}:${warningStartTime}` | a new warning episode starts |
| `challenge_start` / `challenge_remaining` / `challenge_complete` | `${challengeId}:${cueId}` | a new challenge id appears |
| `cycle_start` / `cycle_end` / `cycle_fail` | `${challengeId}:${cueId}` | a new challenge id appears |
| `cycle_hurry` | `${challengeId}:cycle_hurry:${timestamp}` | below-red depleted health after cooldown |

The engine logs `governance.audio_cue.fired` once per token.

---

## The hook (`useGovernanceAudioDuck`)

```js
useGovernanceAudioDuck({
  audioDuck,
  suppress: false,
  suppressCycle: false,
  itemKey: null
});
```

- **`audioDuck`** — engine event descriptor or `null`. Ordinary null ticks leave
  a playing cue alone until `ended`, a real media error, autoplay rejection,
  explicit cancellation, or unmount.
- **`suppress`** — stops the active governance cue and prevents new cues. The
  player sets it when no current item exists, current-video governance is
  bypassed, or base HR is hard-locked.
- **`suppressCycle`** — stops/prevents only descriptors whose `trigger` starts
  with `cycle_`. The player sets it during cadence sensor recovery. Base HR
  warning cues keep playing and may still start in that recovery window.
- **`itemKey`** — current item identity; a change stops the prior item's cue.

### Event and cancellation lifecycles

The effect depends on primitive token/lifecycle inputs, never the descriptor
object. The engine can rebuild an object every tick without cutting or replaying
the cue. Descriptor fields are read from a current ref when an unseen token fires. A bounded set of fired tokens preserves stage deduplication
through null ticks, warning collisions, locks, and recovery. The hook logs
`fitness.audio_duck.start`, `fitness.audio_duck.end` (with the reason) and
`fitness.audio_duck.no_element`.

Explicit suppression, cycle-only recovery, or item change stops the retained
session's cue, which lifts its duck. That cancellation works even when
the latest engine descriptor is already null. An active base HR warning is not
cancelled by cycle-only recovery. A genuinely new token supersedes the previous
session; an already-fired token does not restart it.

### Session model

A session holds the cue's token, trigger and an abort signal. `startSession` plays the asset `governance.<cueId>` on
the shared cue element. `stopSession` aborts it once; the cue stops only if it still owns the shared element, so a
later independent cue keeps playing.

---

## The mix owns the duck

The hook never sets a volume. Each governance asset declares its own duck, and the [audio mix](../audio-mix.md) applies
it to every playing channel while the cue plays, then lifts it. A volume change during a cue therefore changes the
stored level and keeps the dip. The declarations are in `browser/audio/fitnessMixDeclaration.js`; the hook does not
read the descriptor's `duckTo` and `volume`.

## Edge cases (each has an explicit guard)

- **Per-tick object churn** — the engine emits a new `audioDuck` object every
  tick; keying the effect on `token` (not the object) is what stops the SFX from
  being cut and the volume from bouncing.
- **Volume event mid-duck** — `canplay` / resilience-recovery / mount re-applies
  get their level from the mix, which includes the duck, so they cannot
  override it.
- **Autoplay rejection or media error** — `ended` never fires, so the mix lifts
  the duck when playback is rejected or fails.
- **Orphaned SFX on re-token** — a new token calls `stopSession()` on the
  previous session first, stopping its still-owned source and lifting before the
  new duck.
- **Bypass/item exit** — explicit all-cue suppression releases the retained
  session once, even after a null event tick.
- **Sensor recovery** — the producer emits no cycle event and the consumer
  releases only a retained cycle cue; base HR warning/lock audio remains active.
- **One-shots yield** — the unlock chime and the rest timer's sounds (`playCueOnce`) are
  dropped while a governance cue or the powerdown sound has the element (`fitness.cue.yielded`).
  A governance cue takes the element from a one-shot.
- **Newer owner** — cancellation checks source ownership before pausing, so a
  powerdown sound that took the element plays on with its completion callback.
- **Unmount mid-duck** — a dedicated unmount-only effect calls `stopSession()`,
  lifting exactly once.

---

## Configuration ignore rules

Cues are parsed by `GovernanceEngine._normalizeAudioCues(config.audio_cues)`,
which rejects these entries and logs each as `governance.audio_cue.config_rejected`
at warn:

- an unknown `trigger` (not one of the eight supported),
- missing `sound`,
- a `challenge_remaining` entry with no numeric `threshold_seconds`.

`duck_to` / `duckTo` is coerced to a number and clamped to `[0, 1]` (default
`0.1`). Both snake_case (`duck_to`, `threshold_seconds`) and camelCase
(`duckTo`, `thresholdSeconds`) keys are accepted.

---

## Tests

`GovernanceEngine.audioDuck.test.js` covers:

- cue parsing — clamp `duck_to` into `[0,1]`, snake/camel alias acceptance,
  negative-clamp-to-zero;
- `_computeAudioDuck` — descriptor shape, null when no unsatisfied challenge in
  threshold, null without configured cues;
- priority — `governance_warning` over challenge cues, complete/hurry/start
  selection, token shapes;
- composed-state exposure of `audioDuck`, including its trigger;
- full evaluate/state recovery with partial health and decayed zero RPM,
  unavailable manual initialization, and preserved base HR warning precedence.


`useGovernanceAudioDuck.test.jsx` covers the hook against the audio mix with a fake cue element:

- a new token plays the cue and dips every playing channel by the asset's declared duck; the same token never replays;
- the duck lifts on natural end, rejected autoplay, a media error, suppression, an item change and unmount;
- suppression stops only a cue that still owns the shared element, so a powerdown sound that took it keeps playing;
- cycle-only suppression leaves base HR warnings alone;
- a safety cue plays at its fixed level even with the master muted.
